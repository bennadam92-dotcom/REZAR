import { isAfterHours, type HoursException, type OpeningWindow } from "@rezar/core";
import { withPlatform, withTenant } from "@rezar/db";
import { signStreamToken } from "@/lib/auth/stream-token";
import {
  publicUrlFromRequest,
  readTwilioForm,
  verifyTwilioSignature,
} from "@/lib/twilio/signature";
import { connectStream, dialHuman, sayThenVoicemail, twimlResponse } from "@/lib/twilio/twiml";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ROUTE CRITIQUE 1 — appel entrant.
 *
 * Contraintes, dans l'ordre d'importance :
 *
 * 1. Elle ne doit JAMAIS renvoyer une erreur. Un 5xx fait basculer Twilio sur
 *    la `voiceFallbackUrl`, ce qui fonctionne mais dégrade l'appel. Toute
 *    exception est rattrapée et transformée en TwiML de repli.
 * 2. Elle doit répondre vite. Elle fait exactement deux choses : résoudre le
 *    commerce depuis le numéro appelé, et créer la ligne `Call`. Tout le reste
 *    appartient au serveur média.
 * 3. Elle est idempotente. Twilio rejoue : l'unicité sur `provider_call_sid`
 *    transforme le rejeu en mise à jour sans effet.
 */
export async function POST(request: Request): Promise<Response> {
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

    const callSid = params["CallSid"] ?? "";
    const to = params["To"] ?? "";
    const from = params["From"] ?? "";
    // `ForwardedFrom` est renseigné quand l'appel arrive par renvoi depuis le
    // numéro existant du commerce : c'est littéralement un appel qui aurait
    // sonné dans le vide. Le drapeau alimente le revenu récupéré.
    const forwardedFrom = params["ForwardedFrom"] ?? null;

    if (!callSid || !to) return twimlResponse(voicemailOnly());

    const resolved = await resolveTarget(to);
    if (!resolved) {
      return twimlResponse(voicemailOnly());
    }

    // Commerce inactif ou agence suspendue : on ne laisse pas l'appelant dans
    // le vide, on renvoie vers le numéro du propriétaire.
    if (!resolved.isServing) {
      return twimlResponse(
        resolved.ownerPhoneE164
          ? dialHuman({
              toE164: resolved.ownerPhoneE164,
              timeoutSeconds: 25,
              actionUrl: absoluteUrl(request, "/api/voice/fallback?stage=dial"),
            })
          : voicemailOnly(),
      );
    }

    const afterHours = isAfterHours(
      new Date(),
      resolved.timezone,
      resolved.openingHours,
      resolved.hoursExceptions,
    );

    const call = await withTenant(
      { agencyId: resolved.agencyId, businessId: resolved.businessId },
      async (db) =>
        db.call.upsert({
          where: { providerCallSid: callSid },
          create: {
            agencyId: resolved.agencyId,
            businessId: resolved.businessId,
            phoneNumberId: resolved.phoneNumberId,
            agentConfigVersionId: resolved.agentConfigVersionId,
            providerCallSid: callSid,
            direction: "INBOUND",
            fromE164: from,
            toE164: to,
            dialedE164: forwardedFrom,
            status: "RINGING",
            isAfterHours: afterHours,
            isRecoveredMissedCall: forwardedFrom !== null,
            recordingMode: resolved.recordingMode,
          },
          update: {},
          select: { id: true },
        }),
    );

    const token = await signStreamToken({
      callId: call.id,
      agencyId: resolved.agencyId,
      businessId: resolved.businessId,
      providerCallSid: callSid,
    });

    const mediaHost = process.env["MEDIA_WS_URL"];
    if (!mediaHost) return twimlResponse(voicemailOnly());

    return twimlResponse(
      connectStream({
        streamUrl: `${mediaHost}/v1/media?t=${encodeURIComponent(token)}`,
        actionUrl: absoluteUrl(request, `/api/voice/fallback?stage=stream&callId=${call.id}`),
        parameters: { callId: call.id },
      }),
    );
  } catch {
    // Couche de dernier recours côté application : même en cas de panne de la
    // base, l'appelant peut laisser un message.
    return twimlResponse(voicemailOnly());
  }
}

interface ResolvedTarget {
  agencyId: string;
  businessId: string;
  phoneNumberId: string;
  agentConfigVersionId: string | null;
  timezone: string;
  isServing: boolean;
  ownerPhoneE164: string | null;
  recordingMode: "DISABLED" | "ANNOUNCE_ONLY" | "ANNOUNCE_AND_CONSENT";
  openingHours: OpeningWindow[];
  hoursExceptions: HoursException[];
}

/** Résolution du numéro appelé vers un commerce.
 *
 *  En contexte plateforme : à cet instant on ne connaît pas encore le
 *  locataire, donc aucun contexte RLS ne peut être posé. C'est le seul endroit
 *  du chemin d'appel où c'est le cas, et la requête est étroite : un numéro,
 *  son commerce, son agence. */
async function resolveTarget(toE164: string): Promise<ResolvedTarget | null> {
  return withPlatform("résolution du numéro appelé", async (db) => {
    const number = await db.phoneNumber.findUnique({
      where: { e164: toE164 },
      select: {
        id: true,
        agencyId: true,
        businessId: true,
        business: {
          select: {
            id: true,
            agencyId: true,
            status: true,
            timezone: true,
            ownerPhoneE164: true,
            recordingMode: true,
            activeAgentConfigVersionId: true,
            agency: { select: { status: true } },
            openingHours: {
              select: {
                dayOfWeek: true,
                opensAtMin: true,
                closesAtMin: true,
                isEmergencyWindow: true,
              },
            },
            hoursExceptions: {
              where: { date: { gte: startOfToday() } },
              take: 8,
              orderBy: { date: "asc" },
              select: { date: true, isClosed: true, opensAtMin: true, closesAtMin: true },
            },
          },
        },
      },
    });

    const business = number?.business;
    if (!number || !business) return null;

    const agencyOk = business.agency.status === "ACTIVE" || business.agency.status === "TRIALING";

    return {
      agencyId: business.agencyId,
      businessId: business.id,
      phoneNumberId: number.id,
      agentConfigVersionId: business.activeAgentConfigVersionId,
      timezone: business.timezone,
      isServing: agencyOk && business.status === "ACTIVE",
      ownerPhoneE164: business.ownerPhoneE164,
      recordingMode: business.recordingMode,
      openingHours: business.openingHours,
      hoursExceptions: business.hoursExceptions.map((e) => ({
        date: e.date.toISOString().slice(0, 10),
        isClosed: e.isClosed,
        opensAtMin: e.opensAtMin,
        closesAtMin: e.closesAtMin,
      })),
    } satisfies ResolvedTarget;
  });
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function voicemailOnly(): string {
  return sayThenVoicemail({
    message:
      "Bonjour, nous ne pouvons pas prendre votre appel pour le moment. Laissez votre nom, votre numéro et votre message après le signal, nous vous rappelons rapidement.",
    language: "fr-CA",
    recordActionUrl: "/api/voice/fallback?stage=voicemail",
  });
}

function absoluteUrl(request: Request, path: string): string {
  return new URL(path, publicUrlFromRequest(request)).toString();
}
