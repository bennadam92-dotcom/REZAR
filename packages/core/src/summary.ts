import type { UrgencyLevel } from "./escalation";

/**
 * Résumé d'appel.
 *
 * Le résumé est derrière une interface, avec un repli déterministe qui
 * n'appelle aucun modèle. Ce n'est pas de la prudence d'ingénieur : le résumé
 * est ce que le propriétaire lit sur son téléphone entre deux chantiers. Un
 * courriel vide parce qu'un fournisseur avait un incident vaut moins qu'un
 * résumé imparfait mais présent.
 */

export interface CallSummary {
  /** Trois lignes, pas davantage : c'est lu sur un écran de téléphone. */
  summary: string;
  intent: string | null;
  urgency: UrgencyLevel;
  lead: {
    name: string | null;
    phoneE164: string | null;
    addressLine1: string | null;
    city: string | null;
    problemDescription: string | null;
  };
  /** Vrai quand le résumé vient du repli déterministe et non d'un modèle. */
  isFallback: boolean;
}

export interface SummaryInput {
  transcript: string;
  businessName: string;
  serviceNames: readonly string[];
  locale: string;
  callerE164: string;
  outcome: string;
  durationSeconds: number;
  /** Ce que les outils ont déjà collecté pendant l'appel : plus fiable qu'une
   *  extraction a posteriori, donc prioritaire sur la sortie du modèle. */
  known: Partial<CallSummary["lead"]> & { urgency?: UrgencyLevel | null };
}

export interface Summarizer {
  readonly id: string;
  summarize(input: SummaryInput): Promise<CallSummary>;
}

export function buildSummaryPrompt(input: SummaryInput): string {
  return [
    `Tu analyses un appel reçu par ${input.businessName}.`,
    `Services offerts : ${input.serviceNames.join(", ") || "non renseignés"}.`,
    "",
    "Produis un objet JSON avec exactement ces clés :",
    '  summary   : 3 lignes maximum, factuelles, en français, ce que le propriétaire doit savoir',
    '  intent    : une expression courte, ex. "prise de rendez-vous", "demande de prix"',
    '  urgency   : EMERGENCY | URGENT | STANDARD | LOW',
    '  lead      : { name, phoneE164, addressLine1, city, problemDescription }',
    "",
    "Règles :",
    "- N'invente rien. Un champ absent de la conversation vaut null.",
    "- Ne recopie pas la transcription : résume.",
    "- Ne mentionne aucun prix qui n'a pas été prononcé par l'agent.",
    "",
    "Transcription :",
    input.transcript,
  ].join("\n");
}

/**
 * Repli sans modèle.
 *
 * Reprend ce que les outils ont collecté pendant l'appel — qui est de toute
 * façon la source la plus fiable — et compose trois lignes factuelles. Aucune
 * dépendance externe, donc jamais d'échec.
 */
export function fallbackSummary(input: SummaryInput): CallSummary {
  const minutes = Math.max(1, Math.round(input.durationSeconds / 60));
  const lead = {
    name: input.known.name ?? null,
    phoneE164: input.known.phoneE164 ?? input.callerE164,
    addressLine1: input.known.addressLine1 ?? null,
    city: input.known.city ?? null,
    problemDescription: input.known.problemDescription ?? null,
  };

  const lines = [
    `Appel de ${lead.name ?? "un appelant"} au ${lead.phoneE164}, ${minutes} min.`,
    lead.problemDescription ?? "Motif non consigné — voir la transcription.",
    describeOutcome(input.outcome),
  ];

  return {
    summary: lines.join("\n"),
    intent: null,
    urgency: input.known.urgency ?? "STANDARD",
    lead,
    isFallback: true,
  };
}

function describeOutcome(outcome: string): string {
  switch (outcome) {
    case "APPOINTMENT_BOOKED":
      return "Rendez-vous pris.";
    case "TRANSFERRED_TO_HUMAN":
      return "Appel transféré.";
    case "QUALIFIED_LEAD":
      return "Rappel à faire.";
    case "VOICEMAIL_TAKEN":
      return "Message laissé sur la boîte vocale.";
    case "FAILED_FALLBACK":
      return "Incident technique pendant l'appel — à rappeler en priorité.";
    case "SPAM_OR_ROBOCALL":
      return "Démarchage probable.";
    default:
      return "Aucune suite consignée.";
  }
}

/** Les champs collectés par les outils l'emportent toujours sur l'extraction
 *  du modèle : `book_appointment` a fait épeler le numéro, pas le résumeur. */
export function mergeKnownFields(model: CallSummary, input: SummaryInput): CallSummary {
  return {
    ...model,
    urgency: input.known.urgency ?? model.urgency,
    lead: {
      name: input.known.name ?? model.lead.name,
      phoneE164: input.known.phoneE164 ?? model.lead.phoneE164 ?? input.callerE164,
      addressLine1: input.known.addressLine1 ?? model.lead.addressLine1,
      city: input.known.city ?? model.lead.city,
      problemDescription: model.lead.problemDescription ?? input.known.problemDescription ?? null,
    },
  };
}
