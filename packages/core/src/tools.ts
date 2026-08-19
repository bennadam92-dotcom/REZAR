import { z } from "zod";

/** Outils exposés à l'agent. Exécutés dans le processus média, jamais par le
 *  modèle lui-même. Les délais maximaux viennent de docs/02-flux-appel.md §4 :
 *  au-delà, l'outil renvoie une erreur exploitable et l'agent bascule sur la
 *  prise de message plutôt que de laisser un blanc. */

export const checkServiceAreaInput = z.object({
  postalCode: z.string().min(3).max(10).optional(),
  city: z.string().min(1).max(120).optional(),
});

export const lookupServiceInput = z.object({
  query: z.string().min(1).max(200),
});

export const lookupAvailabilityInput = z.object({
  serviceId: z.string().uuid().optional(),
  /** ISO 8601, dans le fuseau du commerce. */
  earliest: z.string().datetime({ offset: true }).optional(),
  latest: z.string().datetime({ offset: true }).optional(),
  preferredPartOfDay: z.enum(["MORNING", "AFTERNOON", "EVENING", "ANY"]).default("ANY"),
  limit: z.number().int().min(1).max(5).default(3),
});

export const bookAppointmentInput = z.object({
  slotStart: z.string().datetime({ offset: true }),
  serviceId: z.string().uuid().optional(),
  staffMemberId: z.string().uuid().optional(),
  customerName: z.string().min(1).max(160),
  customerPhoneE164: z.string().regex(/^\+[1-9]\d{6,14}$/),
  addressLine1: z.string().max(240).optional(),
  city: z.string().max(120).optional(),
  postalCode: z.string().max(10).optional(),
  notes: z.string().max(2000).optional(),
});

export const transferToHumanInput = z.object({
  reason: z.string().min(1).max(500),
  urgency: z.enum(["EMERGENCY", "URGENT", "STANDARD", "LOW"]),
});

export const takeMessageInput = z.object({
  customerName: z.string().min(1).max(160),
  customerPhoneE164: z.string().regex(/^\+[1-9]\d{6,14}$/),
  problemDescription: z.string().min(1).max(2000),
  urgency: z.enum(["EMERGENCY", "URGENT", "STANDARD", "LOW"]),
  addressLine1: z.string().max(240).optional(),
  city: z.string().max(120).optional(),
  postalCode: z.string().max(10).optional(),
});

export const endCallInput = z.object({
  reason: z.enum(["RESOLVED", "CALLER_DONE", "SPAM", "OUT_OF_SCOPE"]),
});

export const TOOL_SCHEMAS = {
  check_service_area: checkServiceAreaInput,
  lookup_service: lookupServiceInput,
  lookup_availability: lookupAvailabilityInput,
  book_appointment: bookAppointmentInput,
  transfer_to_human: transferToHumanInput,
  take_message: takeMessageInput,
  end_call: endCallInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

export type ToolInput<N extends ToolName> = z.infer<(typeof TOOL_SCHEMAS)[N]>;

/** Délai au-delà duquel l'outil abandonne. Dépassé, il renvoie une erreur que
 *  l'agent sait traiter — jamais une attente indéfinie sur le chemin audio. */
export const TOOL_TIMEOUT_MS: Record<ToolName, number> = {
  check_service_area: 200,
  lookup_service: 200,
  lookup_availability: 1_200,
  book_appointment: 1_500,
  transfer_to_human: 2_000,
  take_message: 300,
  end_call: 100,
};

/** Phrase d'attente jouée pendant l'exécution, quand l'outil peut dépasser
 *  ~400 ms. Pré-rendue en audio et mise en cache par version de configuration :
 *  la jouer ne coûte aucune latence de synthèse. */
export const TOOL_FILLER_KEY: Partial<Record<ToolName, string>> = {
  lookup_availability: "filler.checking_calendar",
  book_appointment: "filler.booking",
  transfer_to_human: "filler.transferring",
};

export interface ToolDefinition {
  name: ToolName;
  description: string;
  parameters: unknown;
}

export interface ToolCall {
  id: string;
  name: ToolName;
  rawArguments: string;
}

export type ToolResult =
  | { callId: string; ok: true; data: unknown }
  | { callId: string; ok: false; error: string; recoverable: boolean };

const DESCRIPTIONS: Record<ToolName, string> = {
  check_service_area:
    "Vérifie si le commerce dessert une adresse. Appelle-le avant de proposer un rendez-vous.",
  lookup_service:
    "Retourne un service, sa durée et, SI ET SEULEMENT SI le commerce l'autorise, sa fourchette de prix. Seule source de prix autorisée.",
  lookup_availability:
    "Retourne les prochains créneaux réellement libres dans l'agenda du commerce.",
  book_appointment:
    "Réserve un créneau retourné par lookup_availability. Échoue si le créneau vient d'être pris.",
  transfer_to_human:
    "Transfère l'appel en direct au commerce. À utiliser pour une vraie urgence ou dès que l'appelant demande une personne.",
  take_message:
    "Enregistre la demande et promet un rappel. À utiliser quand la réservation est impossible.",
  end_call: "Termine l'appel proprement après avoir salué l'appelant.",
};

export function toolDefinitions(enabled: {
  booking: boolean;
  transfer: boolean;
}): ToolDefinition[] {
  const names: ToolName[] = ["check_service_area", "lookup_service", "take_message", "end_call"];
  if (enabled.booking) names.unshift("lookup_availability", "book_appointment");
  if (enabled.transfer) names.unshift("transfer_to_human");

  return names.map((name) => ({
    name,
    description: DESCRIPTIONS[name],
    parameters: z.toJSONSchema(TOOL_SCHEMAS[name], { io: "input" }),
  }));
}
