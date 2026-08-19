import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { dispatchMessages, sweepQueuedMessages } from "@/inngest/functions/dispatch-messages";
import { postCall } from "@/inngest/functions/post-call";
import { purgeExpired } from "@/inngest/functions/purge-expired";
import { renderAgentAudio } from "@/inngest/functions/render-agent-audio";

export const runtime = "nodejs";

/** Point d'entrée de la file durable. Aucun traitement lourd n'atteint jamais
 *  une requête HTTP servie à un utilisateur ou à Twilio. */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [postCall, dispatchMessages, sweepQueuedMessages, purgeExpired, renderAgentAudio],
  signingKey: process.env["INNGEST_SIGNING_KEY"],
});
