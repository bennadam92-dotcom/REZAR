import { withPlatform, withTenant } from "@rezar/db";
import {
  publicUrlFromRequest,
  readTwilioForm,
  verifyTwilioSignature,
} from "@/lib/twilio/signature";
import { dialHuman, hangup, sayThenVoicemail, twimlResponse } from "@/lib/twilio/twiml";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ROUTE CRITIQUE 2 — le filet.
 *
 * C'est la route qui tient la promesse « l'appel ne tombe jamais dans le
 * vide ». Elle est invoquée dans quatre situations, distinguées par `stage` :
 *
 *   stage=stream    le flux média s'est fermé — normalement ou parce que la
 *                   machine Fly est morte. L'appel est TOUJOURS en ligne.
 *   stage=dial      un transfert vers un humain s'est terminé. Si personne n'a
 *                   décroché, on enchaîne sur la boîte vocale.
 *   stage=voicemail un message vient d'être enregistré.
 *   stage=hard      repli configuré sur le numéro Twilio lui-même
 *                   (`voiceFallbackUrl`) : notre route principale n'a pas
 *                   répondu.
 *
 * Règle absolue de ce fichier : il ne renvoie jamais autre chose que du TwiML
 * valide. Toute exception se termine par une boîte vocale.
 */
export async function POST(request: Request): Promise<Response> {
  const stage = new URL(request.url).searchParams.get("stage") ?? "hard";
  const callId = new URL(request.url).searchParams.get("callId");

  try {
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

    switch (stage) {
      case "stream":
        return handleStreamEnded(request, params, callId);
      case "dial":
        return handleDialEnded(request, params, callId);
      case "voicemail":
        return handleVoicemailRecorded(params, callId);
      default:
        return handleHardFallback(request, params);
    }
  } catch {
    return twimlResponse(voicemail(request));
  }
}

/** Le flux média s'est fermé. Si la conversation s'est terminée normalement,
 *  le serveur média a déjà marqué l'appel : on raccroche proprement. Sinon,
 *  c'est un plantage en plein appel, et l'appelant est encore là. */
async function handleStreamEnded(
  request: Request,
  params: Record<string, string>,
  callId: string | null,
): Promise<Response> {
  const reason = params["StreamStatus"] ?? params["ErrorCode"] ?? "unknown";
  const context = callId ? await loadCallContext(callId) : null;

  // 1. Transfert demandé par l'agent. C'est le chemin nominal d'une urgence,
  //    pas un repli : l'appel n'est pas marqué en échec.
  if (context?.pendingTransferE164) {
    return twimlResponse(
      dialHuman({
        toE164: context.pendingTransferE164,
        timeoutSeconds: context.transferTimeoutSeconds,
        actionUrl: absoluteUrl(request, `/api/voice/fallback?stage=dial&callId=${callId ?? ""}`),
      }),
    );
  }

  // 2. L'agent a conclu proprement.
  if (context?.completedByAgent) {
    return twimlResponse(hangup());
  }

  // 3. Tout le reste est un plantage en plein appel.
  if (context) {
    await markFallback(context, `stream_ended:${reason}`);
  }

  // L'appelant n'a rien entendu d'anormal : on le transfère.
  if (context?.ownerPhoneE164) {
    return twimlResponse(
      dialHuman({
        toE164: context.ownerPhoneE164,
        timeoutSeconds: 25,
        actionUrl: absoluteUrl(request, `/api/voice/fallback?stage=dial&callId=${callId ?? ""}`),
      }),
    );
  }
  return twimlResponse(voicemail(request));
}

/** Le transfert est terminé. `DialCallStatus` dit si quelqu'un a décroché. */
async function handleDialEnded(
  request: Request,
  params: Record<string, string>,
  callId: string | null,
): Promise<Response> {
  const status = params["DialCallStatus"] ?? "failed";
  const connected = status === "completed" || status === "answered";
  const context = callId ? await loadCallContext(callId) : null;

  if (context) {
    await withTenant(
      { agencyId: context.agencyId, businessId: context.businessId },
      async (db) => {
        await db.call.update({
          where: { id: context.callId },
          data: {
            transferConnected: connected,
            outcome: connected ? "TRANSFERRED_TO_HUMAN" : undefined,
          },
        });
        await db.callEvent.create({
          data: {
            agencyId: context.agencyId,
            businessId: context.businessId,
            callId: context.callId,
            type: connected ? "TRANSFER_CONNECTED" : "TRANSFER_FAILED",
            atMs: 0,
            payload: { dialCallStatus: status },
          },
        });
      },
    );
  }

  if (connected) return twimlResponse(hangup());
  // Personne n'a décroché : dernier niveau utile, la boîte vocale.
  return twimlResponse(voicemail(request));
}

async function handleVoicemailRecorded(
  params: Record<string, string>,
  callId: string | null,
): Promise<Response> {
  const context = callId ? await loadCallContext(callId) : null;
  if (context) {
    await withTenant(
      { agencyId: context.agencyId, businessId: context.businessId },
      async (db) => {
        await db.call.update({
          where: { id: context.callId },
          data: { outcome: "VOICEMAIL_TAKEN" },
        });
        await db.callEvent.create({
          data: {
            agencyId: context.agencyId,
            businessId: context.businessId,
            callId: context.callId,
            type: "VOICEMAIL_STARTED",
            atMs: 0,
            payload: {
              recordingUrl: params["RecordingUrl"] ?? null,
              durationSeconds: Number(params["RecordingDuration"] ?? 0),
            },
          },
        });
      },
    );
  }
  return twimlResponse(hangup());
}

/** Notre route principale n'a pas répondu. On ne sait rien de l'appel : on
 *  résout le strict minimum et on transfère. */
async function handleHardFallback(
  request: Request,
  params: Record<string, string>,
): Promise<Response> {
  const to = params["To"];
  if (!to) return twimlResponse(voicemail(request));

  const owner = await withPlatform("repli dur : résolution du propriétaire", async (db) => {
    const number = await db.phoneNumber.findUnique({
      where: { e164: to },
      select: { business: { select: { ownerPhoneE164: true } } },
    });
    return number?.business?.ownerPhoneE164 ?? null;
  }).catch(() => null);

  if (!owner) return twimlResponse(voicemail(request));

  return twimlResponse(
    dialHuman({
      toE164: owner,
      timeoutSeconds: 25,
      actionUrl: absoluteUrl(request, "/api/voice/fallback?stage=dial"),
    }),
  );
}

interface CallContext {
  callId: string;
  agencyId: string;
  businessId: string;
  ownerPhoneE164: string | null;
  /** L'agent a conclu de lui-même : rien à rattraper. */
  completedByAgent: boolean;
  /** Transfert demandé par l'outil `transfer_to_human`. C'est ici, et non dans
   *  le serveur média, que le numéro est réellement composé. */
  pendingTransferE164: string | null;
  transferTimeoutSeconds: number;
}

async function loadCallContext(callId: string): Promise<CallContext | null> {
  return withPlatform("repli : contexte d'appel", async (db) => {
    const call = await db.call.findUnique({
      where: { id: callId },
      select: {
        id: true,
        agencyId: true,
        businessId: true,
        outcome: true,
        transferAttempted: true,
        transferConnected: true,
        transferToE164: true,
        transferTimeoutSec: true,
        business: { select: { ownerPhoneE164: true } },
      },
    });
    if (!call) return null;
    return {
      callId: call.id,
      agencyId: call.agencyId,
      businessId: call.businessId,
      ownerPhoneE164: call.business.ownerPhoneE164,
      // Une issue déjà posée signifie que l'agent a conclu de lui-même.
      completedByAgent: call.outcome !== "UNKNOWN",
      pendingTransferE164:
        call.transferAttempted && !call.transferConnected ? call.transferToE164 : null,
      transferTimeoutSeconds: call.transferTimeoutSec ?? 20,
    } satisfies CallContext;
  }).catch(() => null);
}

async function markFallback(context: CallContext, reason: string): Promise<void> {
  await withTenant(
    { agencyId: context.agencyId, businessId: context.businessId },
    async (db) => {
      await db.call.update({
        where: { id: context.callId },
        data: {
          fallbackTriggered: true,
          fallbackReason: reason.slice(0, 200),
          // Marqué comme échec : un repli n'est jamais compté comme un appel
          // récupéré dans le rapport mensuel (packages/core/src/revenue.ts).
          outcome: "FAILED_FALLBACK",
        },
      });
      await db.callEvent.create({
        data: {
          agencyId: context.agencyId,
          businessId: context.businessId,
          callId: context.callId,
          type: "FALLBACK_TRIGGERED",
          atMs: 0,
          errorMessage: reason.slice(0, 500),
        },
      });
    },
  ).catch(() => undefined);
}

function voicemail(request: Request): string {
  return sayThenVoicemail({
    message:
      "Désolé, nous ne pouvons pas prendre votre appel pour le moment. Laissez votre nom, votre numéro et votre message après le signal, nous vous rappelons rapidement.",
    language: "fr-CA",
    recordActionUrl: absoluteUrl(request, "/api/voice/fallback?stage=voicemail"),
  });
}

function absoluteUrl(request: Request, path: string): string {
  return new URL(path, publicUrlFromRequest(request)).toString();
}
