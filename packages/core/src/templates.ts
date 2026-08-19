import type { ResolvedBrand } from "./brand";
import { formatCents } from "./money";
import { localeTag } from "./locale";
import type { CallSummary } from "./summary";

/**
 * Gabarits des messages sortants.
 *
 * Règle absolue : **le nom de la plateforme n'apparaît nulle part.** Le
 * commerce reçoit un courriel de son agence, pas de moi. C'est la promesse
 * commerciale que l'agence a vendue à son client, et un seul « propulsé par »
 * oublié en bas de page la casse.
 *
 * Fonctions pures : elles prennent une marque et des données, elles rendent du
 * texte. Aucun envoi, aucun accès réseau — donc entièrement testables, y
 * compris la garantie de non-fuite de marque.
 */

export interface RenderedMessage {
  subject: string | null;
  body: string;
  /** Segments SMS facturés (160 caractères, ou 70 si le texte sort du GSM-7). */
  smsSegments?: number;
}

export interface AppointmentDetails {
  startAt: Date;
  timezone: string;
  serviceName: string | null;
  addressLine1: string | null;
}

/** SMS de confirmation à l'appelant, juste après la prise de rendez-vous. */
export function renderBookingConfirmationSms(params: {
  brand: ResolvedBrand;
  businessName: string;
  customerName: string | null;
  appointment: AppointmentDetails;
  locale: string;
  isTentative: boolean;
}): RenderedMessage {
  const when = formatDateTime(params.appointment.startAt, params.appointment.timezone, params.locale);
  const greeting = params.customerName ? `Bonjour ${params.customerName}, ` : "Bonjour, ";

  const body = params.isTentative
    ? `${greeting}nous avons noté votre demande chez ${params.businessName} pour le ${when}. Nous vous confirmons ce rendez-vous très bientôt.`
    : `${greeting}votre rendez-vous chez ${params.businessName} est confirmé pour le ${when}.${
        params.appointment.addressLine1 ? ` Adresse : ${params.appointment.addressLine1}.` : ""
      }`;

  return { subject: null, body, smsSegments: countSmsSegments(body) };
}

/** SMS au propriétaire. Court par construction : il est lu les mains sales. */
export function renderOwnerAlertSms(params: {
  businessName: string;
  summary: CallSummary;
  callerE164: string;
  outcome: string;
  estimatedValueCents: number;
  currency: string;
}): RenderedMessage {
  const urgent = params.summary.urgency === "EMERGENCY" || params.summary.urgency === "URGENT";
  const head = urgent ? "URGENT — " : "";
  const firstLine = params.summary.summary.split("\n")[0] ?? "Nouvel appel.";

  const body = [
    `${head}${firstLine}`,
    params.summary.lead.problemDescription ?? null,
    `Rappeler : ${params.summary.lead.phoneE164 ?? params.callerE164}`,
    params.estimatedValueCents > 0
      ? `Valeur estimée ${formatCents(params.estimatedValueCents, params.currency)}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  return { subject: null, body, smsSegments: countSmsSegments(body) };
}

/** Courriel de résumé au propriétaire. En texte : il est lu sur un téléphone,
 *  souvent en 4G faible, et il doit rester lisible même sans images. */
export function renderOwnerSummaryEmail(params: {
  brand: ResolvedBrand;
  businessName: string;
  summary: CallSummary;
  callerE164: string;
  startedAt: Date;
  durationSeconds: number;
  timezone: string;
  locale: string;
  outcome: string;
  appointment: AppointmentDetails | null;
  estimatedValueCents: number;
  currency: string;
  recordingUrl: string | null;
  dashboardUrl: string | null;
}): RenderedMessage {
  const when = formatDateTime(params.startedAt, params.timezone, params.locale);
  const minutes = Math.max(1, Math.round(params.durationSeconds / 60));
  const urgent = params.summary.urgency === "EMERGENCY";

  const subject = `${urgent ? "[URGENT] " : ""}Appel ${
    params.summary.lead.name ? `de ${params.summary.lead.name}` : "reçu"
  } — ${when}`;

  const lines: string[] = [
    params.summary.summary,
    "",
    "— Détails —",
    `Appelant : ${params.summary.lead.name ?? "non communiqué"} (${params.summary.lead.phoneE164 ?? params.callerE164})`,
  ];

  if (params.summary.lead.addressLine1 || params.summary.lead.city) {
    lines.push(
      `Adresse : ${[params.summary.lead.addressLine1, params.summary.lead.city].filter(Boolean).join(", ")}`,
    );
  }
  lines.push(`Durée : ${minutes} min · Reçu le ${when}`);
  if (params.summary.urgency) lines.push(`Urgence : ${translateUrgency(params.summary.urgency)}`);

  if (params.appointment) {
    lines.push(
      "",
      "— Rendez-vous —",
      `${params.appointment.serviceName ?? "Intervention"} le ${formatDateTime(params.appointment.startAt, params.appointment.timezone, params.locale)}`,
    );
  }

  if (params.estimatedValueCents > 0) {
    lines.push("", `Valeur estimée du contrat : ${formatCents(params.estimatedValueCents, params.currency)}`);
  }

  if (params.recordingUrl || params.dashboardUrl) {
    lines.push("");
    if (params.recordingUrl) lines.push(`Écouter l'appel : ${params.recordingUrl}`);
    if (params.dashboardUrl) lines.push(`Transcription complète : ${params.dashboardUrl}`);
  }

  if (params.summary.isFallback) {
    lines.push(
      "",
      "Note : ce résumé a été généré automatiquement à partir des informations collectées pendant l'appel.",
    );
  }

  if (params.brand.reportFooterText) lines.push("", params.brand.reportFooterText);

  return { subject, body: lines.join("\n") };
}

/** Alerte au propriétaire quand l'appel a mal tourné. Envoyée SANS résumé :
 *  il n'y a rien à résumer, il y a un client à rappeler. */
export function renderFailedCallAlert(params: {
  businessName: string;
  callerE164: string;
  startedAt: Date;
  timezone: string;
  locale: string;
}): RenderedMessage {
  const when = formatDateTime(params.startedAt, params.timezone, params.locale);
  const body =
    `Un appel reçu le ${when} au ${params.callerE164} n'a pas pu être traité normalement. ` +
    `L'appelant a été redirigé. Nous vous recommandons de le rappeler.`;
  return {
    subject: `Appel à rappeler — ${when}`,
    body,
    smsSegments: countSmsSegments(body),
  };
}

function translateUrgency(urgency: string): string {
  switch (urgency) {
    case "EMERGENCY":
      return "urgence";
    case "URGENT":
      return "à traiter aujourd'hui";
    case "LOW":
      return "faible";
    default:
      return "normale";
  }
}

function formatDateTime(date: Date, timezone: string, locale: string): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/**
 * Segments SMS facturés.
 *
 * Un seul caractère hors GSM-7 fait basculer TOUT le message en UCS-2 et
 * divise la capacité de 160 à 70 caractères. Le piège, pour un produit
 * québécois : `é` et `è` sont dans le GSM-7, mais `ç`, `à`, `ê` et `ô` n'y
 * sont pas. « Ça » en début de phrase double le coût de tous les SMS.
 *
 * Les caractères de la table d'extension (`^ { } [ ] ~ | €`) comptent double
 * même en GSM-7.
 */
const GSM7_BASIC =
  "@\u00a3$\u00a5\u00e8\u00e9\u00f9\u00ec\u00f2\u00c7\n\u00d8\u00f8\r\u00c5\u00e5" +
  "\u0394_\u03a6\u0393\u039b\u03a9\u03a0\u03a8\u03a3\u0398\u039e\u00c6\u00e6\u00df\u00c9" +
  " !\"#\u00a4%&'()*+,-./0123456789:;<=>?" +
  "\u00a1ABCDEFGHIJKLMNOPQRSTUVWXYZ\u00c4\u00d6\u00d1\u00dc\u00a7" +
  "\u00bfabcdefghijklmnopqrstuvwxyz\u00e4\u00f6\u00f1\u00fc\u00e0";
const GSM7_EXTENDED = "^{}\\[~]|\u20ac";

export function countSmsSegments(text: string): number {
  let units = 0;
  for (const char of text) {
    if (GSM7_EXTENDED.includes(char)) units += 2;
    else if (GSM7_BASIC.includes(char)) units += 1;
    else return ucs2Segments(text);
  }
  return units <= 160 ? 1 : Math.ceil(units / 153);
}

function ucs2Segments(text: string): number {
  // UCS-2 compte en unités de code UTF-16 : un emoji en vaut deux.
  const units = text.length;
  return units <= 70 ? 1 : Math.ceil(units / 67);
}
