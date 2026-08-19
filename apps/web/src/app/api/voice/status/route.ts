import { withPlatform, withTenant } from "@rezar/db";
import { inngest } from "@/inngest/client";
import {
  publicUrlFromRequest,
  readTwilioForm,
  verifyTwilioSignature,
} from "@/lib/twilio/signature";
import { markWebhookProcessed, recordWebhookEvent } from "@/lib/webhooks/idempotency";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ROUTE CRITIQUE 3 — fin d'appel.
 *
 * Deux propriétés, l'une commerciale et l'autre de fiabilité :
 *
 * 1. Aucun traitement lourd ici. Un `upsert` de la durée facturable, puis un
 *    événement Inngest. Le résumé, la transcription, les notifications et la
 *    ventilation des coûts vivent dans la file durable.
 * 2. C'est le chemin de survie du post-traitement. Si le serveur média est
 *    mort en plein appel et n'a rien écrit, ce webhook arrive quand même et
 *    déclenche le traitement, en mode dégradé. L'appel n'est jamais perdu.
 */
export async function POST(request: Request): Promise<Response> {
  const { params } = await readTwilioForm(request);

  const authToken = process.env["TWILIO_AUTH_TOKEN"];
  if (
    !authToken ||
    !verifyTwilioSignature({
      authToken,
      signature: request.headers.get("x-twilio-signature"),
      url: publicUrlFromRequest(request),
      params,
    })
  ) {
    return new Response("signature invalide", { status: 403 });
  }

  const callSid = params["CallSid"];
  const callStatus = params["CallStatus"];
  if (!callSid || !callStatus) return new Response(null, { status: 204 });

  // Twilio rejoue les status callbacks. L'identifiant d'événement inclut le
  // statut : « ringing » puis « completed » sont deux événements distincts du
  // même appel, et chacun ne doit être traité qu'une fois.
  const event = await recordWebhookEvent({
    provider: "twilio",
    providerEventId: `${callSid}:${callStatus}`,
    eventType: `call.${callStatus}`,
    signatureVerified: true,
    payload: params,
  });
  if (!event.isNew) return new Response(null, { status: 204 });

  try {
    const call = await withPlatform("statut d'appel : localisation", async (db) =>
      db.call.findUnique({
        where: { providerCallSid: callSid },
        select: { id: true, agencyId: true, businessId: true, postProcessedAt: true },
      }),
    );

    if (!call) {
      await markWebhookProcessed(event.id);
      return new Response(null, { status: 204 });
    }

    const isFinal = FINAL_STATUSES.has(callStatus);
    const durationSeconds = Number(params["CallDuration"] ?? 0);

    await withTenant({ agencyId: call.agencyId, businessId: call.businessId }, async (db) => {
      await db.call.update({
        where: { id: call.id },
        data: {
          status: mapStatus(callStatus),
          ...(isFinal
            ? {
                endedAt: new Date(),
                durationSeconds,
                // Facturé à la minute entamée : la conversion est faite au
                // moment de l'agrégat, on stocke ici les secondes brutes.
                billableSeconds: durationSeconds,
              }
            : {}),
        },
      });
    });

    // Un seul événement de post-traitement par appel, quel que soit le nombre
    // de rejeux : la clé d'idempotence est le SID.
    if (isFinal && !call.postProcessedAt) {
      await inngest.send({
        name: "call/completed",
        id: `call-completed:${callSid}`,
        data: { callId: call.id, providerCallSid: callSid },
      });
    }

    await markWebhookProcessed(event.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    await markWebhookProcessed(event.id, error instanceof Error ? error.message : String(error));
    // 500 volontaire : Twilio réessaie, et l'événement est repassé en FAILED
    // donc rejouable.
    return new Response("échec du traitement", { status: 500 });
  }
}

const FINAL_STATUSES = new Set(["completed", "busy", "failed", "no-answer", "canceled"]);

function mapStatus(
  twilioStatus: string,
): "RINGING" | "IN_PROGRESS" | "COMPLETED" | "FAILED" | "NO_ANSWER" | "BUSY" | "CANCELED" {
  switch (twilioStatus) {
    case "ringing":
    case "queued":
    case "initiated":
      return "RINGING";
    case "in-progress":
      return "IN_PROGRESS";
    case "completed":
      return "COMPLETED";
    case "busy":
      return "BUSY";
    case "no-answer":
      return "NO_ANSWER";
    case "canceled":
      return "CANCELED";
    default:
      return "FAILED";
  }
}
