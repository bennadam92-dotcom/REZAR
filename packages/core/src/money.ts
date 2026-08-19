/** L'argent facturé est en cents (Int). Les coûts fournisseurs sont en
 *  micro-cents (BigInt) : un appel peut coûter 0,0004 $ de tokens, et on ne
 *  met jamais de flottant sur de l'argent. */
export const MICROS_PER_CENT = 1_000n;

export function centsToMicros(cents: number): bigint {
  return BigInt(Math.round(cents)) * MICROS_PER_CENT;
}

/** Arrondi au cent supérieur : on ne sous-facture jamais une fraction. */
export function microsToCentsCeil(micros: bigint): number {
  const q = micros / MICROS_PER_CENT;
  return Number(micros % MICROS_PER_CENT === 0n ? q : q + 1n);
}

export function formatCents(cents: number, currency = "CAD", locale = "fr-CA"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

/** Les minutes sont facturées à la minute entamée, comme chez les opérateurs. */
export function billableMinutes(seconds: number): number {
  return Math.ceil(Math.max(0, seconds) / 60);
}
