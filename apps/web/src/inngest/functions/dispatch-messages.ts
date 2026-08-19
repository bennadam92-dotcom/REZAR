import { withPlatform, withTenant } from "@rezar/db";
import { transportFor, type MessageTransport } from "@/lib/notify";
import { inngest } from "../client";

/**
 * Envoi des messages en file.
 *
 * Séparé du pipeline post-appel : un échec d'envoi ne doit rejouer ni le
 * résumé ni la ventilation des coûts.
 *
 * Un message déjà `SENT` est ignoré. C'est ce qui garantit qu'un rejeu
 * n'envoie jamais deux fois le même résumé au propriétaire — la table est
 * l'état de vérité, pas l'événement.
 */
export const dispatchMessages = inngest.createFunction(
  { id: "dispatch-messages", retries: 3, concurrency: { limit: 40 } },
  { event: "call/messages.queued" },
  async ({ event, step }) => {
    const { callId, agencyId, businessId } = event.data;
    const ctx = { agencyId, businessId };

    const messages = await step.run("load-queued", async () =>
      withTenant(ctx, async (db) =>
        db.message.findMany({
          where: { callId, status: { in: ["QUEUED", "FAILED"] } },
          select: {
            id: true,
            channel: true,
            toAddress: true,
            fromAddress: true,
            subject: true,
            body: true,
          },
        }),
      ),
    );

    const results = [];
    for (const message of messages) {
      results.push(await step.run(`send-${message.id}`, async () => sendOne(ctx, message)));
    }
    return { callId, sent: results.filter(Boolean).length, total: messages.length };
  },
);

/**
 * Filet de rattrapage.
 *
 * Un message peut rester en file si l'événement de déclenchement s'est perdu,
 * ou si le pipeline s'est arrêté entre l'écriture et l'émission. Sans ce
 * balayage, un résumé jamais reçu ne se voit qu'à la plainte du client.
 */
export const sweepQueuedMessages = inngest.createFunction(
  { id: "sweep-queued-messages", retries: 2 },
  { cron: "*/10 * * * *" },
  async ({ step }) => {
    const stale = new Date(Date.now() - 5 * 60_000);

    const messages = await step.run("find-stale", async () =>
      withPlatform("balayage des messages en file", async (db) =>
        db.message.findMany({
          where: { status: "QUEUED", queuedAt: { lte: stale } },
          orderBy: { queuedAt: "asc" },
          take: 200,
          select: {
            id: true,
            agencyId: true,
            businessId: true,
            channel: true,
            toAddress: true,
            fromAddress: true,
            subject: true,
            body: true,
          },
        }),
      ),
    );

    for (const message of messages) {
      await step.run(`sweep-${message.id}`, async () =>
        sendOne({ agencyId: message.agencyId, businessId: message.businessId }, message),
      );
    }
    return { swept: messages.length };
  },
);

export interface SendableMessage {
  id: string;
  channel: string;
  toAddress: string;
  fromAddress: string;
  subject: string | null;
  body: string;
}

/** Le transport est injectable pour que la classification des échecs —
 *  définitif ou temporaire — soit testable sans appeler un fournisseur. */
export async function sendOne(
  ctx: { agencyId: string; businessId: string },
  message: SendableMessage,
  override?: MessageTransport,
): Promise<boolean> {
  const channel = message.channel as "SMS" | "EMAIL";
  const transport = override ?? transportFor(channel);

  try {
    const result = await transport.send({
      channel,
      toAddress: message.toAddress,
      fromAddress: message.fromAddress,
      subject: message.subject,
      body: message.body,
    });

    await withTenant(ctx, async (db) => {
      await db.message.update({
        where: { id: message.id },
        data: {
          status: "SENT",
          provider: transport.id,
          providerMessageId: result.providerMessageId,
          sentAt: new Date(),
        },
      });
    });
    return true;
  } catch (error) {
    const permanent =
      typeof error === "object" && error !== null && "permanentFailure" in error
        ? Boolean((error as { permanentFailure?: unknown }).permanentFailure)
        : false;

    await withTenant(ctx, async (db) => {
      await db.message.update({
        where: { id: message.id },
        data: {
          // UNDELIVERED est terminal : le balayage ne le reprendra pas.
          // Réessayer un numéro invalide brûle du quota sans rien changer.
          status: permanent ? "UNDELIVERED" : "FAILED",
          errorMessage: error instanceof Error ? error.message.slice(0, 500) : String(error),
        },
      });
    });
    return false;
  }
}
