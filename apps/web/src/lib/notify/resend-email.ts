import type { MessageTransport, OutboundMessage, SendResult } from "./provider";

/** Courriel transactionnel. L'expéditeur vient de la marque de l'agence — le
 *  commerce ne doit jamais voir un domaine de plateforme. Le domaine doit donc
 *  être vérifié côté fournisseur (SPF/DKIM), ce que gère `CustomDomain`. */
export function resendEmailTransport(config: { apiKey: string }): MessageTransport {
  return {
    id: "resend",
    channel: "EMAIL",

    async send(message: OutboundMessage): Promise<SendResult> {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: message.fromName
            ? `${message.fromName} <${message.fromAddress}>`
            : message.fromAddress,
          to: [message.toAddress],
          ...(message.replyTo ? { reply_to: message.replyTo } : {}),
          subject: message.subject ?? "(sans objet)",
          text: message.body,
        }),
      });

      const payload = (await response.json()) as { id?: string; message?: string; name?: string };

      if (!response.ok) {
        const permanent = response.status === 422 || payload.name === "validation_error";
        throw Object.assign(new Error(`Resend ${response.status} : ${payload.message ?? "échec"}`), {
          permanentFailure: permanent,
        });
      }

      return { providerMessageId: payload.id ?? null };
    },
  };
}
