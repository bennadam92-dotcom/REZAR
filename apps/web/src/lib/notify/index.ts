import type { MessageTransport } from "./provider";
import { resendEmailTransport } from "./resend-email";
import { twilioSmsTransport } from "./twilio-sms";

export * from "./provider";

/** Transport de secours : consigne et rend la main. Permet de faire tourner le
 *  pipeline complet en développement sans clé de fournisseur, plutôt que de
 *  faire échouer des étapes qui n'ont rien à voir. */
function loggingTransport(channel: "SMS" | "EMAIL"): MessageTransport {
  return {
    id: "console",
    channel,
    async send(message) {
      console.log(
        JSON.stringify({ level: "warn", msg: "transport non configuré", channel, to: message.toAddress }),
      );
      return { providerMessageId: null };
    },
  };
}

export function transportFor(channel: "SMS" | "EMAIL"): MessageTransport {
  if (channel === "SMS") {
    const accountSid = process.env["TWILIO_ACCOUNT_SID"];
    const authToken = process.env["TWILIO_AUTH_TOKEN"];
    return accountSid && authToken
      ? twilioSmsTransport({ accountSid, authToken })
      : loggingTransport("SMS");
  }
  const apiKey = process.env["RESEND_API_KEY"];
  return apiKey ? resendEmailTransport({ apiKey }) : loggingTransport("EMAIL");
}
