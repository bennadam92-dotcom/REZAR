import { withPlatform } from "@rezar/db";

/**
 * Enregistrement d'un webhook avant traitement.
 *
 * L'unicité `(provider, providerEventId)` est la garantie d'idempotence :
 * Twilio et Stripe rejouent, et un rejeu doit être inoffensif. La fonction
 * renvoie `false` quand l'événement a déjà été vu — l'appelant répond 200 sans
 * rien refaire.
 */
export async function recordWebhookEvent(params: {
  provider: string;
  providerEventId: string;
  eventType: string;
  signatureVerified: boolean;
  payload: unknown;
  agencyId?: string | null;
  businessId?: string | null;
}): Promise<{ isNew: boolean; id: string }> {
  return withPlatform("enregistrement de webhook", async (db) => {
    const existing = await db.webhookEvent.findUnique({
      where: {
        provider_providerEventId: {
          provider: params.provider,
          providerEventId: params.providerEventId,
        },
      },
      select: { id: true },
    });
    if (existing) return { isNew: false, id: existing.id };

    const created = await db.webhookEvent.create({
      data: {
        provider: params.provider,
        providerEventId: params.providerEventId,
        eventType: params.eventType,
        signatureVerified: params.signatureVerified,
        status: params.signatureVerified ? "PROCESSING" : "DISCARDED",
        payload: params.payload as never,
        agencyId: params.agencyId ?? null,
        businessId: params.businessId ?? null,
      },
      select: { id: true },
    });
    return { isNew: true, id: created.id };
  });
}

export async function markWebhookProcessed(id: string, error?: string): Promise<void> {
  await withPlatform("clôture de webhook", async (db) => {
    await db.webhookEvent.update({
      where: { id },
      data: error
        ? { status: "FAILED", lastError: error.slice(0, 2_000), attempts: { increment: 1 } }
        : { status: "PROCESSED", processedAt: new Date() },
    });
  });
}
