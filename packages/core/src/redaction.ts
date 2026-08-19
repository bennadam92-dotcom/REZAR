/**
 * Expurgation des données sensibles d'une transcription.
 *
 * Un appelant finit toujours par dicter quelque chose qu'il ne devrait pas :
 * un numéro de carte pour « réserver le créneau », un numéro d'assurance
 * sociale. Ce texte part ensuite par courriel au propriétaire et vit un an en
 * base. La version expurgée est celle affichée par défaut dans l'interface.
 *
 * Le vrai risque ici est le FAUX POSITIF : masquer un numéro de téléphone ou
 * un code postal rendrait la transcription inutilisable, et le produit avec.
 * D'où la validation de Luhn plutôt qu'une simple recherche de chiffres.
 */

export type RedactionKind = "CARD" | "SIN" | "LONG_DIGITS";

export interface Redaction {
  kind: RedactionKind;
  /** Position dans le texte d'origine, pour l'audit. Jamais la valeur. */
  index: number;
  length: number;
}

export interface RedactionResult {
  text: string;
  redactions: Redaction[];
}

const LABELS: Record<RedactionKind, string> = {
  CARD: "[carte masquée]",
  SIN: "[NAS masqué]",
  LONG_DIGITS: "[numéro masqué]",
};

/** Suites de chiffres éventuellement séparées par espaces, tirets ou points. */
const DIGIT_RUN = /\d(?:[\s\u00a0\u202f.-]?\d){7,24}/g;

export function redactPii(text: string): RedactionResult {
  const redactions: Redaction[] = [];

  const out = text.replace(DIGIT_RUN, (match, offset: number) => {
    const digits = match.replace(/\D/g, "");
    const kind = classify(digits);
    if (!kind) return match;
    redactions.push({ kind, index: offset, length: match.length });
    return LABELS[kind];
  });

  return { text: out, redactions };
}

function classify(digits: string): RedactionKind | null {
  // Carte de crédit : 13 à 19 chiffres ET valide selon Luhn. Sans Luhn, tout
  // numéro de commande à 16 chiffres serait masqué.
  if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return "CARD";

  // NAS canadien : exactement 9 chiffres, également validé par Luhn.
  if (digits.length === 9 && luhn(digits)) return "SIN";

  // Au-delà de 19 chiffres, aucune donnée légitime ne se dicte au téléphone.
  if (digits.length > 19) return "LONG_DIGITS";

  // 10 à 12 chiffres : numéros de téléphone nord-américains, numéros de
  // dossier, de facture. On ne touche pas.
  return null;
}

export function luhn(digits: string): boolean {
  if (digits.length < 2) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = digits.charCodeAt(i) - 48;
    if (value < 0 || value > 9) return false;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}
