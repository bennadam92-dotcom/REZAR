import type { MessageTransport, OutboundMessage, SendResult } from "./provider";

/** SMS via l'API REST Twilio. Un `fetch`, pas le SDK : cette fonction tourne
 *  dans un pas Inngest et n'a besoin de rien d'autre. */
export function twilioSmsTransport(config: {
  accountSid: string;
  authToken: string;
}): MessageTransport {
  return {
    id: "twilio",
    channel: "SMS",

    async send(message: OutboundMessage): Promise<SendResult> {
      const body = new URLSearchParams({
        To: message.toAddress,
        From: message.fromAddress,
        Body: message.body,
      });

      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`,
            "content-type": "application/x-www-form-urlencoded",
          },
          body,
        },
      );

      const payload = (await response.json()) as { sid?: string; code?: number; message?: string };

      if (!response.ok) {
        // 21211 numéro invalide, 21610 désinscrit, 21614 pas un mobile :
        // réessayer ne changerait rien et brûlerait du quota.
        const permanent = [21211, 21610, 21614, 21408].includes(payload.code ?? 0);
        throw Object.assign(
          new Error(`Twilio ${payload.code ?? response.status} : ${payload.message ?? "échec"}`),
          { permanentFailure: permanent },
        );
      }

      return { providerMessageId: payload.sid ?? null };
    },
  };
}
