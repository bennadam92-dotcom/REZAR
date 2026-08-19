/** Garde-fous, appliqués par du code et non par la bonne volonté du modèle.
 *  Voir docs/02-flux-appel.md §5. */

/** Minuscules, accents retirés, apostrophes typographiques normalisées,
 *  espaces compressés. « Parler à quelqu'un » et « parler a quelquun »
 *  doivent tous deux déclencher l'escalade. */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export interface EscalationKeywordHit {
  keyword: string;
  /** Position dans le texte normalisé, pour l'horodatage dans CallEvent. */
  index: number;
}

/** Couche 2 : interception déterministe sur le flux de l'appelant.
 *  Coût mesuré en microsecondes, exécutée sur chaque segment de transcription. */
export function detectEscalationRequest(
  callerText: string,
  keywords: readonly string[],
): EscalationKeywordHit | null {
  if (keywords.length === 0) return null;
  const haystack = normalizeForMatch(callerText);

  let best: EscalationKeywordHit | null = null;
  for (const keyword of keywords) {
    const needle = normalizeForMatch(keyword);
    if (needle.length === 0) continue;
    const index = haystack.indexOf(needle);
    if (index !== -1 && (best === null || index < best.index)) {
      best = { keyword, index };
    }
  }
  return best;
}

export type PriceDisclosurePolicy = "NEVER" | "RANGE_ONLY" | "EXACT_ALLOWED";

/** Montants prononcés, en cents. Couvre « 300 $ », « 300$ », « $300 »,
 *  « 300 dollars », « 1 250,50 $ » et « 1,250.50 ». */
export function extractMoneyMentionsCents(text: string): number[] {
  const pattern =
    /(?:\$\s*([\d][\d\s\u00a0\u202f.,]*)|([\d][\d\s\u00a0\u202f.,]*)\s*(?:\$|dollars?|piastres?|bucks?))/gi;
  const out: number[] = [];

  for (const match of text.matchAll(pattern)) {
    const raw = match[1] ?? match[2];
    if (!raw) continue;
    const cents = parseAmountToCents(raw);
    if (cents !== null) out.push(cents);
  }
  return out;
}

function parseAmountToCents(raw: string): number | null {
  let s = raw.replace(/[\s\u00a0\u202f]/g, "");
  // Le dernier séparateur suivi de 1 ou 2 chiffres est décimal ; les autres
  // sont des séparateurs de milliers. « 1,250.50 » comme « 1 250,50 ».
  const decimal = /[.,](\d{1,2})$/.exec(s);
  let fraction = 0;
  if (decimal?.[1]) {
    fraction = Number(decimal[1].padEnd(2, "0"));
    s = s.slice(0, decimal.index);
  }
  const whole = Number(s.replace(/[.,]/g, ""));
  if (!Number.isFinite(whole)) return null;
  return whole * 100 + fraction;
}

export interface PriceGuardrailViolation {
  amountCents: number;
  reason: "POLICY_FORBIDS_PRICES" | "AMOUNT_NOT_AUTHORIZED";
}

/** Couche 3 : détection a posteriori sur la transcription de l'agent.
 *
 *  On ne peut pas dédire ce qui a été prononcé. On peut garantir que le
 *  propriétaire l'apprend le jour même et non trois mois plus tard, et que
 *  l'appel est marqué. */
export function checkPriceGuardrail(
  agentText: string,
  policy: PriceDisclosurePolicy,
  authorizedCents: readonly number[],
): PriceGuardrailViolation[] {
  const mentions = extractMoneyMentionsCents(agentText);
  if (mentions.length === 0) return [];

  if (policy === "NEVER") {
    return mentions.map((amountCents) => ({
      amountCents,
      reason: "POLICY_FORBIDS_PRICES" as const,
    }));
  }

  const allowed = new Set(authorizedCents);
  return mentions
    .filter((cents) => !allowed.has(cents))
    .map((amountCents) => ({ amountCents, reason: "AMOUNT_NOT_AUTHORIZED" as const }));
}
