import {
  isAfterHours,
  type EscalationRule,
  type HoursException,
  type OpeningWindow,
  type ServiceAreaRule,
  type ServiceRecord,
  type Slot,
  type TenantContext,
  type UrgencyLevel,
} from "@rezar/core";
import { withTenant } from "@rezar/db";
import type { CalendarConnectionRef } from "./calendar/external";
import type { StreamTokenClaims } from "./stream-token";
import type { SessionUsageLike, VoiceCostLike } from "./types";

/**
 * Tout ce dont un appel a besoin, chargé une fois au décrochage.
 *
 * Une seule requête, une seule transaction. Rien ne doit être rechargé pendant
 * la conversation : un aller-retour vers la base au milieu d'une phrase se
 * paierait en latence audible.
 *
 * Chargé depuis l'`AgentConfigVersion` ACTIVE et non depuis la configuration
 * modifiable : l'appel reste rattaché à une version figée.
 */

export interface StaffRef {
  id: string;
  name: string;
  phoneE164: string | null;
  isOwner: boolean;
  transferPriority: number;
  isBookable: boolean;
}

/** État accumulé pendant l'appel. Sert de garde-fou : on ne réserve que des
 *  créneaux qu'on a réellement proposés. */
export interface CallState {
  serviceId: string | null;
  urgency: UrgencyLevel | null;
  offeredSlots: Slot[];
  contactId: string | null;
  appointmentId: string | null;
  partialAvailability: boolean;
  /** Montants réellement renvoyés par `lookup_service`. Tout autre montant
   *  prononcé par l'agent est une violation détectable (garde-fous, couche 3). */
  authorizedAmountsCents: number[];
}

export interface CallBundle {
  ctx: TenantContext;
  callId: string;
  agencyId: string;
  businessId: string;
  timezone: string;
  locales: string[];
  currency: string;
  callerE164: string;
  callStartedAtMs: number;

  business: {
    name: string;
    ownerPhoneE164: string | null;
    averageJobValueCents: number;
    emergencyJobValueCents: number | null;
  };
  agent: {
    voiceId: string;
    bookingEnabled: boolean;
    transferEnabled: boolean;
    voicemailEnabled: boolean;
    allowPriceQuotes: boolean;
    collectAddress: boolean;
    escalationKeywords: string[];
    uncertaintyFallbackText: string | null;
  };
  compiledPrompt: string;

  services: ServiceRecord[];
  serviceAreas: ServiceAreaRule[];
  staff: StaffRef[];
  escalationRules: EscalationRule[];
  openingHours: OpeningWindow[];
  hoursExceptions: HoursException[];
  calendarConnections: CalendarConnectionRef[];
  isAfterHours: boolean;

  agentConfigVersionId: string;
  recordingMode: "DISABLED" | "ANNOUNCE_ONLY" | "ANNOUNCE_AND_CONSENT";
  recordingRetentionDays: number;
  state: CallState;

  logEvent(type: string, atMs: number, payload?: Record<string, unknown>): Promise<void>;
  markRecordingAnnounced(): Promise<void>;
  finalize(input: {
    reason: string;
    bargeInCount: number;
    medianResponseLatencyMs: number | null;
    usage: SessionUsageLike | null;
    /** Ventilation calculée par le fournisseur vocal lui-même : lui seul
     *  connaît ses tarifs et sa façon de compter. */
    cost: VoiceCostLike | null;
  }): Promise<void>;
}

export async function loadCallBundle(claims: StreamTokenClaims): Promise<CallBundle> {
  const ctx: TenantContext = { agencyId: claims.agencyId, businessId: claims.businessId };

  const call = await withTenant(ctx, async (db) =>
    db.call.findUniqueOrThrow({
      where: { id: claims.callId },
      select: {
        id: true,
        fromE164: true,
        startedAt: true,
        agentConfigVersion: { select: { id: true, compiledPrompt: true } },
        business: {
          select: {
            name: true,
            timezone: true,
            currency: true,
            supportedLocales: true,
            ownerPhoneE164: true,
            averageJobValueCents: true,
            emergencyJobValueCents: true,
            recordingMode: true,
            recordingRetentionDays: true,
            agentConfig: {
              select: {
                voiceId: true,
                bookingEnabled: true,
                transferEnabled: true,
                voicemailEnabled: true,
                allowPriceQuotes: true,
                collectAddress: true,
                escalationKeywordsFr: true,
                escalationKeywordsEn: true,
                uncertaintyFallbackText: true,
              },
            },
            services: { where: { isBookable: true } },
            serviceAreas: true,
            staffMembers: { where: { isActive: true }, orderBy: { transferPriority: "asc" } },
            escalationRules: { where: { isActive: true }, orderBy: { priority: "asc" } },
            openingHours: true,
            hoursExceptions: { where: { date: { gte: startOfTodayUtc() } }, take: 30 },
            calendarConnections: { where: { status: { not: "DISCONNECTED" } } },
          },
        },
      },
    }),
  );

  const b = call.business;
  const agentConfig = b.agentConfig;
  const versionId = call.agentConfigVersion?.id ?? "draft";

  const openingHours: OpeningWindow[] = b.openingHours.map((h) => ({
    dayOfWeek: h.dayOfWeek,
    opensAtMin: h.opensAtMin,
    closesAtMin: h.closesAtMin,
    isEmergencyWindow: h.isEmergencyWindow,
  }));
  const hoursExceptions: HoursException[] = b.hoursExceptions.map((e) => ({
    date: e.date.toISOString().slice(0, 10),
    isClosed: e.isClosed,
    opensAtMin: e.opensAtMin,
    closesAtMin: e.closesAtMin,
  }));

  return {
    ctx,
    callId: call.id,
    agencyId: claims.agencyId,
    businessId: claims.businessId,
    timezone: b.timezone,
    locales: b.supportedLocales,
    currency: b.currency,
    callerE164: call.fromE164,
    callStartedAtMs: call.startedAt.getTime(),

    business: {
      name: b.name,
      ownerPhoneE164: b.ownerPhoneE164,
      averageJobValueCents: b.averageJobValueCents,
      emergencyJobValueCents: b.emergencyJobValueCents,
    },
    agent: {
      voiceId: agentConfig?.voiceId ?? "default",
      bookingEnabled: agentConfig?.bookingEnabled ?? true,
      transferEnabled: agentConfig?.transferEnabled ?? true,
      voicemailEnabled: agentConfig?.voicemailEnabled ?? true,
      allowPriceQuotes: agentConfig?.allowPriceQuotes ?? false,
      collectAddress: agentConfig?.collectAddress ?? true,
      escalationKeywords: [
        ...(agentConfig?.escalationKeywordsFr ?? []),
        ...(agentConfig?.escalationKeywordsEn ?? []),
      ],
      uncertaintyFallbackText: agentConfig?.uncertaintyFallbackText ?? null,
    },
    compiledPrompt: call.agentConfigVersion?.compiledPrompt ?? "",

    services: b.services.map(
      (s): ServiceRecord => ({
        id: s.id,
        name: s.name,
        description: s.description,
        priceDisclosure: s.priceDisclosure,
        priceMinCents: s.priceMinCents,
        priceMaxCents: s.priceMaxCents,
        priceNote: s.priceNote,
        durationMinutes: s.durationMinutes,
        bufferBeforeMinutes: s.bufferBeforeMinutes,
        bufferAfterMinutes: s.bufferAfterMinutes,
        isEmergencyEligible: s.isEmergencyEligible,
        isBookable: s.isBookable,
      }),
    ),
    serviceAreas: b.serviceAreas.map(
      (a): ServiceAreaRule => ({
        id: a.id,
        label: a.label,
        postalPrefixes: a.postalPrefixes,
        cities: a.cities,
        centerLatitude: a.centerLatitude ? Number(a.centerLatitude) : null,
        centerLongitude: a.centerLongitude ? Number(a.centerLongitude) : null,
        radiusKm: a.radiusKm,
        isServed: a.isServed,
        travelFeeCents: a.travelFeeCents,
      }),
    ),
    staff: b.staffMembers.map(
      (s): StaffRef => ({
        id: s.id,
        name: s.name,
        phoneE164: s.phoneE164,
        isOwner: s.isOwner,
        transferPriority: s.transferPriority,
        isBookable: s.isBookable,
      }),
    ),
    escalationRules: b.escalationRules.map(
      (r): EscalationRule => ({
        id: r.id,
        name: r.name,
        priority: r.priority,
        isActive: r.isActive,
        matchUrgency: r.matchUrgency,
        matchKeywords: r.matchKeywords,
        matchServiceIds: r.matchServiceIds,
        onlyOutsideOpeningHours: r.onlyOutsideOpeningHours,
        onlyInsideOpeningHours: r.onlyInsideOpeningHours,
        action: r.action as EscalationRule["action"],
        transferToStaffMemberId: r.transferToStaffMemberId,
        transferToE164: r.transferToE164,
        transferTimeoutSeconds: r.transferTimeoutSeconds,
        fallbackAction: r.fallbackAction as EscalationRule["action"],
      }),
    ),
    openingHours,
    hoursExceptions,
    calendarConnections: b.calendarConnections.map(
      (c): CalendarConnectionRef => ({
        id: c.id,
        provider: c.provider,
        status: c.status,
        calendarId: c.calendarId,
        externalAccountEmail: c.externalAccountEmail,
      }),
    ),
    isAfterHours: isAfterHours(new Date(), b.timezone, openingHours, hoursExceptions),

    agentConfigVersionId: versionId,
    recordingMode: b.recordingMode,
    recordingRetentionDays: b.recordingRetentionDays,
    state: {
      serviceId: null,
      urgency: null,
      offeredSlots: [],
      contactId: null,
      appointmentId: null,
      partialAvailability: false,
      authorizedAmountsCents: [],
    },

    async logEvent(type, atMs, payload) {
      await withTenant(ctx, async (db) => {
        await db.callEvent.create({
          data: {
            agencyId: claims.agencyId,
            businessId: claims.businessId,
            callId: claims.callId,
            type: type as never,
            atMs,
            payload: (payload ?? null) as never,
          },
        });
      }).catch(() => undefined);
    },

    async markRecordingAnnounced() {
      await withTenant(ctx, async (db) => {
        await db.call.update({
          where: { id: claims.callId },
          data: { recordingAnnouncedAt: new Date() },
        });
      }).catch(() => undefined);
    },

    async finalize(input) {
      await withTenant(ctx, async (db) => {
        await db.call.update({
          where: { id: claims.callId },
          data: {
            endReason: input.reason.slice(0, 200),
            bargeInCount: input.bargeInCount,
            medianResponseLatencyMs: input.medianResponseLatencyMs,
          },
        });

        // L'usage du fournisseur vocal n'existe QUE dans ce processus : la
        // session se ferme, les compteurs disparaissent. On les écrit ici,
        // et le pipeline post-appel complète les autres postes sans les
        // écraser. Sans cette écriture, la marge par appel reste aveugle sur
        // son poste le plus cher.
        if (input.usage && input.cost) {
          await db.callCost.upsert({
            where: { callId: claims.callId },
            create: {
              agencyId: claims.agencyId,
              businessId: claims.businessId,
              callId: claims.callId,
              sttMicros: input.cost.sttMicros,
              ttsMicros: input.cost.ttsMicros,
              llmMicros: input.cost.llmMicros,
              llmInputTokens: input.usage.inputTokens,
              llmOutputTokens: input.usage.outputTokens,
              llmCachedTokens: input.usage.cachedTokens,
              currency: input.cost.currency,
            },
            update: {
              sttMicros: input.cost.sttMicros,
              ttsMicros: input.cost.ttsMicros,
              llmMicros: input.cost.llmMicros,
              llmInputTokens: input.usage.inputTokens,
              llmOutputTokens: input.usage.outputTokens,
              llmCachedTokens: input.usage.cachedTokens,
              currency: input.cost.currency,
            },
          });
        }
      }).catch(() => undefined);
    },
  };
}

function startOfTodayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
