import type { EscalationRule, SessionUsageLike } from "./types";
import { withTenant } from "@rezar/db";
import type { StreamTokenClaims } from "./stream-token";

/**
 * Tout ce dont un appel a besoin, chargé une fois au décrochage.
 *
 * Chargé depuis l'`AgentConfigVersion` ACTIVE, pas depuis la configuration
 * modifiable : l'appel est rattaché à une version figée, et le prompt exact
 * reste consultable six mois plus tard (docs/01 §3).
 */
export interface CallBundle {
  callId: string;
  agencyId: string;
  businessId: string;
  timezone: string;
  locales: string[];
  compiledPrompt: string;
  agent: {
    voiceId: string;
    bookingEnabled: boolean;
    transferEnabled: boolean;
    voicemailEnabled: boolean;
    escalationKeywords: string[];
    uncertaintyFallbackText: string | null;
  };
  escalationRules: EscalationRule[];
  /** Préfixe des audios pré-rendus, par version de configuration. */
  audioPrefix: string;
  greetingAudioKey: string;

  logEvent(type: string, atMs: number, payload?: Record<string, unknown>): Promise<void>;
  markRecordingAnnounced(): Promise<void>;
  finalize(input: {
    reason: string;
    bargeInCount: number;
    medianResponseLatencyMs: number | null;
    usage: SessionUsageLike | null;
  }): Promise<void>;
}

export async function loadCallBundle(claims: StreamTokenClaims): Promise<CallBundle> {
  const ctx = { agencyId: claims.agencyId, businessId: claims.businessId };

  const loaded = await withTenant(ctx, async (db) => {
    const call = await db.call.findUniqueOrThrow({
      where: { id: claims.callId },
      select: {
        id: true,
        agentConfigVersion: {
          select: { id: true, compiledPrompt: true, snapshot: true, version: true },
        },
        business: {
          select: {
            timezone: true,
            supportedLocales: true,
            agentConfig: {
              select: {
                voiceId: true,
                bookingEnabled: true,
                transferEnabled: true,
                voicemailEnabled: true,
                escalationKeywordsFr: true,
                escalationKeywordsEn: true,
                uncertaintyFallbackText: true,
              },
            },
            escalationRules: {
              where: { isActive: true },
              orderBy: { priority: "asc" },
            },
          },
        },
      },
    });
    return call;
  });

  const agent = loaded.business.agentConfig;
  const versionId = loaded.agentConfigVersion?.id ?? "draft";

  return {
    callId: loaded.id,
    agencyId: claims.agencyId,
    businessId: claims.businessId,
    timezone: loaded.business.timezone,
    locales: loaded.business.supportedLocales,
    compiledPrompt: loaded.agentConfigVersion?.compiledPrompt ?? "",
    agent: {
      voiceId: agent?.voiceId ?? "default",
      bookingEnabled: agent?.bookingEnabled ?? true,
      transferEnabled: agent?.transferEnabled ?? true,
      voicemailEnabled: agent?.voicemailEnabled ?? true,
      escalationKeywords: [
        ...(agent?.escalationKeywordsFr ?? []),
        ...(agent?.escalationKeywordsEn ?? []),
      ],
      uncertaintyFallbackText: agent?.uncertaintyFallbackText ?? null,
    },
    escalationRules: loaded.business.escalationRules.map((r) => ({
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
    })),
    audioPrefix: `agent-audio/${versionId}`,
    greetingAudioKey: `agent-audio/${versionId}/greeting`,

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
            answeredAt: new Date(),
          },
        });
      }).catch(() => undefined);
    },
  };
}
