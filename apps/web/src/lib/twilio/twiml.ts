/** Construction de TwiML.
 *
 *  Volontairement écrit à la main plutôt que via le SDK : ces réponses sont
 *  servies sur le chemin critique d'un appel entrant, et le repli doit pouvoir
 *  être produit même si tout le reste est indisponible. */

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function twimlResponse(body: string): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, {
    status: 200,
    headers: { "content-type": "text/xml; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Branche l'appel sur le serveur média. `action` est invoquée dès que le flux
 *  se ferme, quelle qu'en soit la raison : c'est la couche 2 du filet
 *  (docs/02-flux-appel.md §6). L'appel est encore en ligne à ce moment-là. */
export function connectStream(params: {
  streamUrl: string;
  actionUrl: string;
  parameters?: Record<string, string>;
}): string {
  const custom = Object.entries(params.parameters ?? {})
    .map(([name, value]) => `<Parameter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`)
    .join("");
  return (
    `<Connect action="${escapeXml(params.actionUrl)}" method="POST">` +
    `<Stream url="${escapeXml(params.streamUrl)}">${custom}</Stream>` +
    `</Connect>`
  );
}

/** Transfert vers un humain. `action` reprend la main si personne ne décroche :
 *  sans elle, un transfert sans réponse laisserait l'appelant dans le vide. */
export function dialHuman(params: {
  toE164: string;
  callerIdE164?: string;
  timeoutSeconds: number;
  actionUrl: string;
  record?: boolean;
}): string {
  const attrs = [
    `timeout="${Math.max(5, Math.min(60, params.timeoutSeconds))}"`,
    `action="${escapeXml(params.actionUrl)}"`,
    `method="POST"`,
    params.callerIdE164 ? `callerId="${escapeXml(params.callerIdE164)}"` : "",
    params.record ? `record="record-from-answer-dual"` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<Dial ${attrs}><Number>${escapeXml(params.toE164)}</Number></Dial>`;
}

export function sayThenVoicemail(params: {
  message: string;
  language: string;
  recordActionUrl: string;
  maxLengthSeconds?: number;
}): string {
  return (
    `<Say language="${escapeXml(params.language)}">${escapeXml(params.message)}</Say>` +
    `<Record maxLength="${params.maxLengthSeconds ?? 120}" playBeep="true" ` +
    `action="${escapeXml(params.recordActionUrl)}" method="POST" trim="trim-silence"/>` +
    `<Hangup/>`
  );
}

export function hangup(): string {
  return "<Hangup/>";
}
