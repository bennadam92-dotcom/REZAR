import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { postCall } from "@/inngest/functions/post-call";

export const runtime = "nodejs";

/** Point d'entrée de la file durable. Aucun traitement lourd n'atteint jamais
 *  une requête HTTP servie à un utilisateur ou à Twilio. */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [postCall],
  signingKey: process.env["INNGEST_SIGNING_KEY"],
});
