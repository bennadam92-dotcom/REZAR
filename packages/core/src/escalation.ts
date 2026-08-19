import { normalizeForMatch } from "./guardrails";

export type UrgencyLevel = "EMERGENCY" | "URGENT" | "STANDARD" | "LOW";

export type EscalationAction =
  | "TRANSFER"
  | "BOOK"
  | "VOICEMAIL"
  | "SMS_OWNER"
  | "CALLBACK_PROMISE";

export interface EscalationRule {
  id: string;
  name: string;
  priority: number;
  isActive: boolean;
  matchUrgency?: UrgencyLevel | null;
  matchKeywords: readonly string[];
  matchServiceIds: readonly string[];
  onlyOutsideOpeningHours: boolean;
  onlyInsideOpeningHours: boolean;
  action: EscalationAction;
  transferToStaffMemberId?: string | null;
  transferToE164?: string | null;
  transferTimeoutSeconds: number;
  fallbackAction: EscalationAction;
}

export interface EscalationInput {
  urgency: UrgencyLevel;
  /** Transcription cumulée de l'appelant. */
  callerText: string;
  serviceId?: string | null;
  isAfterHours: boolean;
}

export interface EscalationDecision {
  ruleId: string;
  ruleName: string;
  action: EscalationAction;
  transferToStaffMemberId?: string | null;
  transferToE164?: string | null;
  transferTimeoutSeconds: number;
  fallbackAction: EscalationAction;
  matchedOn: string[];
}

/** Le modèle classe, cette fonction décide.
 *
 *  Toutes les conditions renseignées d'une règle doivent être satisfaites. Les
 *  règles sont évaluées par `priority` croissante, la première qui correspond
 *  gagne. Aucune correspondance renvoie `null` : l'appelant est alors traité
 *  par le flux normal de prise de rendez-vous. */
export function evaluateEscalation(
  rules: readonly EscalationRule[],
  input: EscalationInput,
): EscalationDecision | null {
  const haystack = normalizeForMatch(input.callerText);
  const ordered = rules
    .filter((r) => r.isActive)
    .slice()
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

  for (const rule of ordered) {
    const matchedOn: string[] = [];

    if (rule.matchUrgency) {
      if (rule.matchUrgency !== input.urgency) continue;
      matchedOn.push(`urgency=${rule.matchUrgency}`);
    }

    if (rule.matchKeywords.length > 0) {
      const hit = rule.matchKeywords.find((k) => haystack.includes(normalizeForMatch(k)));
      if (!hit) continue;
      matchedOn.push(`keyword=${hit}`);
    }

    if (rule.matchServiceIds.length > 0) {
      if (!input.serviceId || !rule.matchServiceIds.includes(input.serviceId)) continue;
      matchedOn.push(`service=${input.serviceId}`);
    }

    if (rule.onlyOutsideOpeningHours) {
      if (!input.isAfterHours) continue;
      matchedOn.push("outsideHours");
    }

    if (rule.onlyInsideOpeningHours) {
      if (input.isAfterHours) continue;
      matchedOn.push("insideHours");
    }

    // Une règle sans aucune condition est un attrape-tout volontaire.
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      action: rule.action,
      transferToStaffMemberId: rule.transferToStaffMemberId ?? null,
      transferToE164: rule.transferToE164 ?? null,
      transferTimeoutSeconds: rule.transferTimeoutSeconds,
      fallbackAction: rule.fallbackAction,
      matchedOn,
    };
  }

  return null;
}
