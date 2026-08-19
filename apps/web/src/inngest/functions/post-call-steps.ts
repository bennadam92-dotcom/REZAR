import {
  assembleTranscript,
  attributeRevenueMicros,
  computeCallCost,
  fallbackSummary,
  renderBookingConfirmationSms,
  renderFailedCallAlert,
  renderOwnerAlertSms,
  renderOwnerSummaryEmail,
  resolveBrand,
  type CallSummary,
  type ResolvedBrand,
  type SummaryInput,
  type UrgencyLevel,
} from "@rezar/core";
import { withPlatform, withTenant } from "@rezar/db";
import { defaultSummarizer, defaultTariff } from "@/lib/pipeline/config";

/**
 * Étapes du pipeline post-appel.
 *
 * Chacune est autonome et rejouable : Inngest ne relance que ce qui a échoué,
 * et les tests d'intégration les appellent directement.
 */

/** Attention : cet objet traverse une frontière `step.run`, donc il est
 *  sérialisé en JSON. Un `Date` en ressortirait en `string`, et
 *  `Intl.DateTimeFormat` produirait une date invalide dans les courriels.
 *  Les instants voyagent donc en ISO et sont revivifiés explicitement. */
export interface CallRecord {
  id: string;
  agencyId: string;
  businessId: string;
  fromE164: string;
  startedAtIso: string;
  durationSeconds: number;
  billableSeconds: number;
  outcome: string;
  urgency: UrgencyLevel | null;
  estimatedValueCents: number;
  transferAttempted: boolean;
  transferConnected: boolean;
  isAfterHours: boolean;
  isRecoveredMissedCall: boolean;
  fallbackTriggered: boolean;
}

export interface PipelineContext {
  ctx: { agencyId: string; businessId: string };
  call: CallRecord;
  business: {
    name: string;
    timezone: string;
    currency: string;
    locale: string;
    ownerPhoneE164: string | null;
    ownerEmail: string | null;
    recordingRetentionDays: number;
    transcriptRetentionDays: number;
    averageJobValueCents: number;
  };
  brand: ResolvedBrand;
  staffContacts: Array<{ phoneE164: string | null; email: string | null }>;
  serviceNames: string[];
  plan: {
    perBusinessPriceCents: number;
    includedMinutesPerBusiness: number;
    overagePerMinuteCents: number;
  };
}

export async function loadContext(callId: string): Promise<PipelineContext | null> {
  return withPlatform("post-appel : chargement", async (db) => {
    const call = await db.call.findUnique({
      where: { id: callId },
      select: {
        id: true,
        agencyId: true,
        businessId: true,
        fromE164: true,
        startedAt: true,
        durationSeconds: true,
        billableSeconds: true,
        outcome: true,
        urgency: true,
        estimatedValueCents: true,
        transferAttempted: true,
        transferConnected: true,
        isAfterHours: true,
        isRecoveredMissedCall: true,
        fallbackTriggered: true,
      },
    });
    if (!call) return null;

    const business = await db.business.findUniqueOrThrow({
      where: { id: call.businessId },
      select: {
        name: true,
        timezone: true,
        currency: true,
        primaryLocale: true,
        ownerPhoneE164: true,
        ownerEmail: true,
        recordingRetentionDays: true,
        transcriptRetentionDays: true,
        averageJobValueCents: true,
        services: { select: { name: true } },
        staffMembers: {
          where: { isActive: true, receivesCallSummaries: true },
          select: { phoneE164: true, email: true },
        },
        agency: {
          select: {
            brands: true,
            subscription: {
              select: {
                plan: {
                  select: {
                    perBusinessPriceCents: true,
                    includedMinutesPerBusiness: true,
                    overagePerMinuteCents: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    return {
      ctx: { agencyId: call.agencyId, businessId: call.businessId },
      call: { ...call, startedAtIso: call.startedAt.toISOString() },
      business: {
        name: business.name,
        timezone: business.timezone,
        currency: business.currency,
        locale: business.primaryLocale,
        ownerPhoneE164: business.ownerPhoneE164,
        ownerEmail: business.ownerEmail,
        recordingRetentionDays: business.recordingRetentionDays,
        transcriptRetentionDays: business.transcriptRetentionDays,
        averageJobValueCents: business.averageJobValueCents,
      },
      brand: resolveBrand(business.agency.brands, call.businessId),
      staffContacts: business.staffMembers,
      serviceNames: business.services.map((s) => s.name),
      plan: business.agency.subscription?.plan ?? {
        perBusinessPriceCents: 0,
        includedMinutesPerBusiness: 0,
        overagePerMinuteCents: 0,
      },
    } satisfies PipelineContext;
  });
}

/** Les segments ont été écrits pendant l'appel. Il reste à les recomposer, à
 *  produire la version expurgée et à poser la date de purge. */
export async function completeTranscript(context: PipelineContext) {
  return withTenant(context.ctx, async (db) => {
    const transcript = await db.transcript.findUnique({
      where: { callId: context.call.id },
      select: { id: true, segments: { select: { speaker: true, startMs: true, text: true } } },
    });

    if (!transcript) return { fullText: "", redactedText: "", wordCount: 0 };

    const assembled = assembleTranscript(transcript.segments);
    const startedAtMs = Date.parse(context.call.startedAtIso);
    const purgeAt = new Date(
      startedAtMs + context.business.transcriptRetentionDays * 24 * 60 * 60 * 1_000,
    );

    await db.transcript.update({
      where: { id: transcript.id },
      data: {
        fullText: assembled.fullText,
        redactedText: assembled.redactedText,
        wordCount: assembled.wordCount,
        purgeAt,
      },
    });

    // La rétention de l'audio est distincte de celle du texte : la valeur
    // métier est dans le texte, le risque de vie privée est dans la voix.
    await db.recording.updateMany({
      where: { callId: context.call.id },
      data: {
        purgeAt: new Date(
          startedAtMs + context.business.recordingRetentionDays * 24 * 60 * 60 * 1_000,
        ),
      },
    });

    return assembled;
  });
}

export async function summarize(context: PipelineContext, transcript: string): Promise<CallSummary> {
  const lead = await withTenant(context.ctx, async (db) =>
    db.lead.findUnique({ where: { callId: context.call.id } }),
  );

  const input: SummaryInput = {
    transcript,
    businessName: context.business.name,
    serviceNames: context.serviceNames,
    locale: context.business.locale,
    callerE164: context.call.fromE164,
    outcome: context.call.outcome,
    durationSeconds: context.call.durationSeconds,
    known: {
      name: lead?.name ?? null,
      phoneE164: lead?.phoneE164 ?? null,
      addressLine1: lead?.addressLine1 ?? null,
      city: lead?.city ?? null,
      problemDescription: lead?.problemDescription ?? null,
      urgency: lead?.urgency ?? context.call.urgency ?? null,
    },
  };

  // Sans transcription exploitable, appeler un modèle est du gaspillage : le
  // repli déterministe dit déjà tout ce qu'on sait.
  if (transcript.trim().length < 40) return fallbackSummary(input);

  return defaultSummarizer().summarize(input);
}

export async function persistSummary(context: PipelineContext, summary: CallSummary): Promise<void> {
  await withTenant(context.ctx, async (db) => {
    await db.call.update({
      where: { id: context.call.id },
      data: {
        summary: summary.summary,
        intent: summary.intent,
        urgency: summary.urgency,
      },
    });

    await db.lead.updateMany({
      where: { callId: context.call.id },
      data: {
        name: summary.lead.name ?? undefined,
        addressLine1: summary.lead.addressLine1 ?? undefined,
        city: summary.lead.city ?? undefined,
        problemDescription: summary.lead.problemDescription ?? undefined,
        urgency: summary.urgency,
      },
    });
  });
}

export async function notifyCaller(context: PipelineContext, summary: CallSummary): Promise<void> {
  const appointment = await withTenant(context.ctx, async (db) =>
    db.appointment.findFirst({
      where: { callId: context.call.id },
      orderBy: { startAt: "asc" },
      select: {
        startAt: true,
        timezone: true,
        addressLine1: true,
        customerName: true,
        customerPhoneE164: true,
        externalSyncedAt: true,
        serviceOffering: { select: { name: true } },
      },
    }),
  );

  if (!appointment?.customerPhoneE164) return;

  const message = renderBookingConfirmationSms({
    brand: context.brand,
    businessName: context.business.name,
    customerName: appointment.customerName ?? summary.lead.name,
    appointment: {
      startAt: appointment.startAt,
      timezone: appointment.timezone,
      serviceName: appointment.serviceOffering?.name ?? null,
      addressLine1: appointment.addressLine1,
    },
    locale: context.business.locale,
    // Sans synchronisation externe confirmée, on n'affirme rien.
    isTentative: appointment.externalSyncedAt === null,
  });

  await queueMessage(context, {
    channel: "SMS",
    toAddress: appointment.customerPhoneE164,
    templateKey: "booking_confirmation_caller",
    subject: null,
    body: message.body,
    segments: message.smsSegments ?? 1,
  });
}

export async function notifyOwner(context: PipelineContext, summary: CallSummary): Promise<void> {
  // Un appel qui a mal tourné n'a pas de résumé à envoyer : il a un client à
  // rappeler. Le message est différent, et il part quand même.
  if (context.call.outcome === "FAILED_FALLBACK" || context.call.fallbackTriggered) {
    const alert = renderFailedCallAlert({
      businessName: context.business.name,
      callerE164: context.call.fromE164,
      startedAt: new Date(context.call.startedAtIso),
      timezone: context.business.timezone,
      locale: context.business.locale,
    });
    await fanOutToOwner(context, alert, "call_failed_owner");
    return;
  }

  if (context.call.outcome === "SPAM_OR_ROBOCALL") return;

  const email = renderOwnerSummaryEmail({
    brand: context.brand,
    businessName: context.business.name,
    summary,
    callerE164: context.call.fromE164,
    startedAt: new Date(context.call.startedAtIso),
    durationSeconds: context.call.durationSeconds,
    timezone: context.business.timezone,
    locale: context.business.locale,
    outcome: context.call.outcome,
    appointment: null,
    estimatedValueCents: context.call.estimatedValueCents,
    currency: context.business.currency,
    recordingUrl: null,
    dashboardUrl: null,
  });
  await fanOutToOwner(context, email, "call_summary_owner", "EMAIL");

  // Le SMS ne double le courriel que si ça presse : sinon c'est du bruit, et
  // le bruit fait désactiver les notifications.
  if (summary.urgency === "EMERGENCY" || summary.urgency === "URGENT") {
    const sms = renderOwnerAlertSms({
      businessName: context.business.name,
      summary,
      callerE164: context.call.fromE164,
      outcome: context.call.outcome,
      estimatedValueCents: context.call.estimatedValueCents,
      currency: context.business.currency,
    });
    await fanOutToOwner(context, sms, "call_alert_owner", "SMS");
  }
}

async function fanOutToOwner(
  context: PipelineContext,
  message: { subject: string | null; body: string; smsSegments?: number },
  templateKey: string,
  channel: "SMS" | "EMAIL" = "SMS",
): Promise<void> {
  const recipients =
    channel === "EMAIL"
      ? unique([
          context.business.ownerEmail,
          ...context.staffContacts.map((s) => s.email),
        ])
      : unique([
          context.business.ownerPhoneE164,
          ...context.staffContacts.map((s) => s.phoneE164),
        ]);

  for (const toAddress of recipients) {
    await queueMessage(context, {
      channel,
      toAddress,
      templateKey,
      subject: message.subject,
      body: message.body,
      segments: message.smsSegments ?? 1,
    });
  }
}

/**
 * Écrit la ligne `Message` en file. **N'envoie rien.**
 *
 * L'envoi est déclenché par un événement unique émis en fin de pipeline, et
 * rattrapé par un balayage périodique. Émettre un événement par message depuis
 * ici était fragile : si l'émission échouait après l'écriture, le message
 * restait en `QUEUED` pour toujours — un résumé jamais reçu, et personne pour
 * s'en apercevoir.
 *
 * La clé d'idempotence (appel, gabarit, destinataire) garantit qu'une reprise
 * du pas Inngest ne duplique jamais un message.
 */
async function queueMessage(
  context: PipelineContext,
  params: {
    channel: "SMS" | "EMAIL";
    toAddress: string;
    templateKey: string;
    subject: string | null;
    body: string;
    segments: number;
  },
): Promise<void> {
  const idempotencyKey = `${context.call.id}:${params.templateKey}:${params.toAddress}`;

  await withTenant(context.ctx, async (db) =>
    db.message
      .create({
        data: {
          agencyId: context.ctx.agencyId,
          businessId: context.ctx.businessId,
          callId: context.call.id,
          channel: params.channel,
          direction: "OUTBOUND",
          templateKey: params.templateKey,
          toAddress: params.toAddress,
          fromAddress:
            params.channel === "EMAIL"
              ? context.brand.emailFromAddress
              : (context.brand.smsSenderId ?? ""),
          subject: params.subject,
          body: params.body,
          segments: params.segments,
          status: "QUEUED",
          idempotencyKey,
        },
        select: { id: true },
      })
      // Violation d'unicité : le message existe déjà, c'est exactement ce que
      // la clé d'idempotence doit produire.
      .catch(() => null),
  );
}

export async function computeCosts(context: PipelineContext): Promise<void> {
  const minutesBefore = await withTenant(context.ctx, async (db) => {
    const period = await db.usagePeriod.findFirst({
      where: { businessId: context.ctx.businessId, periodStart: monthStart(context.call.startedAtIso) },
      select: { voiceSeconds: true },
    });
    return Math.ceil((period?.voiceSeconds ?? 0) / 60);
  });

  const smsSegments = await withTenant(context.ctx, async (db) =>
    db.message.aggregate({
      where: { callId: context.call.id, channel: "SMS" },
      _sum: { segments: true },
    }),
  );

  // L'usage du fournisseur vocal a été écrit par le serveur média à la
  // fermeture de la session : lui seul le connaissait. On le relit au lieu de
  // le remettre à zéro — sinon la marge par appel ignore son poste le plus
  // cher.
  const existing = await withTenant(context.ctx, async (db) =>
    db.callCost.findUnique({
      where: { callId: context.call.id },
      select: {
        sttMicros: true,
        ttsMicros: true,
        llmMicros: true,
        llmInputTokens: true,
        llmOutputTokens: true,
        llmCachedTokens: true,
      },
    }),
  );

  const recording = await withTenant(context.ctx, async (db) =>
    db.recording.findUnique({
      where: { callId: context.call.id },
      select: { sizeBytes: true },
    }),
  );

  const cost = computeCallCost({
    billableSeconds: context.call.billableSeconds,
    transferSeconds: context.call.transferConnected ? context.call.durationSeconds : 0,
    smsSegments: smsSegments._sum.segments ?? 0,
    recordingBytes: recording?.sizeBytes ?? 0,
    recordingRetentionDays: context.business.recordingRetentionDays,
    voice: {
      sttMicros: existing?.sttMicros ?? 0n,
      ttsMicros: existing?.ttsMicros ?? 0n,
      llmMicros: existing?.llmMicros ?? 0n,
    },
    tariff: defaultTariff(),
    llmTokens: {
      input: existing?.llmInputTokens ?? 0,
      output: existing?.llmOutputTokens ?? 0,
      cached: existing?.llmCachedTokens ?? 0,
    },
  });

  const revenueMicros = attributeRevenueMicros({
    billableSeconds: context.call.billableSeconds,
    perBusinessPriceCents: context.plan.perBusinessPriceCents,
    includedMinutesPerBusiness: context.plan.includedMinutesPerBusiness,
    overagePerMinuteCents: context.plan.overagePerMinuteCents,
    minutesUsedBeforeCall: minutesBefore,
  });

  await withTenant(context.ctx, async (db) => {
    await db.callCost.upsert({
      where: { callId: context.call.id },
      create: {
        agencyId: context.ctx.agencyId,
        businessId: context.ctx.businessId,
        callId: context.call.id,
        ...cost,
        attributedRevenueMicros: revenueMicros,
      },
      update: { ...cost, attributedRevenueMicros: revenueMicros },
    });
  });
}

/** Agrégat mensuel. Recalculé depuis les appels de la période plutôt
 *  qu'incrémenté : un rejeu d'événement ne peut pas gonfler les compteurs. */
export async function rollupUsage(context: PipelineContext): Promise<void> {
  const periodStart = monthStart(context.call.startedAtIso);
  const periodEnd = monthEnd(context.call.startedAtIso);

  await withTenant(context.ctx, async (db) => {
    const calls = await db.call.findMany({
      where: {
        businessId: context.ctx.businessId,
        startedAt: { gte: periodStart, lt: new Date(periodEnd.getTime() + 24 * 60 * 60 * 1_000) },
      },
      select: {
        outcome: true,
        urgency: true,
        isAfterHours: true,
        isRecoveredMissedCall: true,
        billableSeconds: true,
        transferConnected: true,
      },
    });

    const appointments = await db.appointment.count({
      where: { businessId: context.ctx.businessId, createdAt: { gte: periodStart } },
    });

    const voiceSeconds = calls.reduce((sum, c) => sum + c.billableSeconds, 0);

    const data = {
      agencyId: context.ctx.agencyId,
      businessId: context.ctx.businessId,
      periodStart,
      periodEnd,
      callsTotal: calls.length,
      callsAnswered: calls.filter((c) => c.outcome !== "UNKNOWN").length,
      callsAfterHours: calls.filter((c) => c.isAfterHours).length,
      callsRecovered: calls.filter((c) => c.isRecoveredMissedCall).length,
      callsTransferred: calls.filter((c) => c.transferConnected).length,
      appointmentsBooked: appointments,
      leadsQualified: calls.filter((c) => c.outcome === "QUALIFIED_LEAD").length,
      voiceSeconds,
      includedMinutes: context.plan.includedMinutesPerBusiness,
      overageMinutes: Math.max(
        0,
        Math.ceil(voiceSeconds / 60) - context.plan.includedMinutesPerBusiness,
      ),
    };

    await db.usagePeriod.upsert({
      where: { businessId_periodStart: { businessId: context.ctx.businessId, periodStart } },
      create: data,
      update: data,
    });
  });
}

function unique(values: Array<string | null>): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v && v.trim())))];
}

function monthStart(iso: string): Date {
  const date = new Date(iso);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function monthEnd(iso: string): Date {
  const date = new Date(iso);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}
