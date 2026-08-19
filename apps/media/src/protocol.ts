/** Messages Twilio Media Streams.
 *
 *  Le message qui compte pour la latence perçue est `clear` : il vide le
 *  tampon audio sortant côté Twilio. Sans lui, l'agent continue de parler
 *  pendant plusieurs centaines de millisecondes après une interruption, et le
 *  barge-in ne s'entend pas. */

export interface TwilioStartMessage {
  event: "start";
  streamSid: string;
  start: {
    callSid: string;
    accountSid: string;
    customParameters?: Record<string, string>;
  };
}

export interface TwilioMediaMessage {
  event: "media";
  streamSid: string;
  media: { track: "inbound" | "outbound"; chunk: string; timestamp: string; payload: string };
}

export interface TwilioMarkMessage {
  event: "mark";
  streamSid: string;
  mark: { name: string };
}

export interface TwilioStopMessage {
  event: "stop";
  streamSid: string;
  stop: { callSid: string; accountSid: string };
}

export type TwilioInbound =
  | TwilioStartMessage
  | TwilioMediaMessage
  | TwilioMarkMessage
  | TwilioStopMessage
  | { event: "connected"; protocol: string; version: string };

export function outboundMedia(streamSid: string, frame: Buffer): string {
  return JSON.stringify({
    event: "media",
    streamSid,
    media: { payload: frame.toString("base64") },
  });
}

/** Barge-in : vide immédiatement ce que Twilio n'a pas encore joué. */
export function clearBuffer(streamSid: string): string {
  return JSON.stringify({ event: "clear", streamSid });
}

export function mark(streamSid: string, name: string): string {
  return JSON.stringify({ event: "mark", streamSid, mark: { name } });
}
