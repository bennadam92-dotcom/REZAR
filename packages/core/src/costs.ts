/**
 * Coût réel d'un appel, et marge.
 *
 * Tout est en micro-cents (`bigint`) : un appel peut coûter 400 micro-cents de
 * tokens, et un flottant sur de l'argent finit toujours par diverger sur un
 * million d'appels.
 *
 * La marge par commerce est une exigence produit, pas un tableau de bord de
 * confort : c'est ce qui dit si un client est rentable avant qu'il ne coûte
 * plus qu'il ne rapporte.
 */

export interface ProviderTariff {
  /** Micro-cents par minute d'appel entrant chez l'opérateur. */
  telephonyPerMinute: bigint;
  /** Minute de jambe sortante, pendant un transfert. */
  transferPerMinute: bigint;
  smsPerSegment: bigint;
  /** Micro-cents par gigaoctet-mois, proratisés à la durée de rétention. */
  storagePerGbMonth: bigint;
}

export interface VoiceCost {
  sttMicros: bigint;
  ttsMicros: bigint;
  llmMicros: bigint;
}

export interface CallCostInput {
  billableSeconds: number;
  transferSeconds: number;
  smsSegments: number;
  recordingBytes: number;
  recordingRetentionDays: number;
  voice: VoiceCost;
  tariff: ProviderTariff;
  llmTokens: { input: number; output: number; cached: number };
}

export interface CallCostBreakdown {
  telephonyMicros: bigint;
  transferMicros: bigint;
  sttMicros: bigint;
  ttsMicros: bigint;
  llmMicros: bigint;
  smsMicros: bigint;
  storageMicros: bigint;
  totalCostMicros: bigint;
  llmInputTokens: number;
  llmOutputTokens: number;
  llmCachedTokens: number;
}

const GB = 1_073_741_824n;

export function computeCallCost(input: CallCostInput): CallCostBreakdown {
  // Les opérateurs facturent à la minute entamée, pas à la seconde.
  const billedMinutes = BigInt(Math.ceil(Math.max(0, input.billableSeconds) / 60));
  const transferMinutes = BigInt(Math.ceil(Math.max(0, input.transferSeconds) / 60));

  const telephonyMicros = billedMinutes * input.tariff.telephonyPerMinute;
  const transferMicros = transferMinutes * input.tariff.transferPerMinute;
  const smsMicros = BigInt(Math.max(0, input.smsSegments)) * input.tariff.smsPerSegment;

  const storageMicros =
    (BigInt(Math.max(0, Math.round(input.recordingBytes))) *
      input.tariff.storagePerGbMonth *
      BigInt(Math.max(0, input.recordingRetentionDays))) /
    (GB * 30n);

  const totalCostMicros =
    telephonyMicros +
    transferMicros +
    input.voice.sttMicros +
    input.voice.ttsMicros +
    input.voice.llmMicros +
    smsMicros +
    storageMicros;

  return {
    telephonyMicros,
    transferMicros,
    sttMicros: input.voice.sttMicros,
    ttsMicros: input.voice.ttsMicros,
    llmMicros: input.voice.llmMicros,
    smsMicros,
    storageMicros,
    totalCostMicros,
    llmInputTokens: input.llmTokens.input,
    llmOutputTokens: input.llmTokens.output,
    llmCachedTokens: input.llmTokens.cached,
  };
}

export interface RevenueAttributionInput {
  billableSeconds: number;
  /** Prix mensuel facturé à l'agence pour ce commerce, en cents. */
  perBusinessPriceCents: number;
  includedMinutesPerBusiness: number;
  overagePerMinuteCents: number;
  /** Minutes déjà consommées ce mois-ci, AVANT cet appel. */
  minutesUsedBeforeCall: number;
}

/**
 * Part de revenu imputée à un appel.
 *
 * Sous le forfait, chaque minute incluse « vaut » le prix mensuel divisé par
 * les minutes incluses. Au-delà, elle vaut le tarif de dépassement. Un appel à
 * cheval sur la bascule est réparti entre les deux.
 *
 * C'est une convention, pas une vérité comptable — mais c'est une convention
 * stable, et c'est ce qui rend la marge par appel comparable d'un mois à
 * l'autre.
 */
export function attributeRevenueMicros(input: RevenueAttributionInput): bigint {
  const minutes = Math.ceil(Math.max(0, input.billableSeconds) / 60);
  if (minutes === 0) return 0n;

  const included = Math.max(0, input.includedMinutesPerBusiness);
  const remainingIncluded = Math.max(0, included - Math.max(0, input.minutesUsedBeforeCall));
  const includedMinutesUsed = Math.min(minutes, remainingIncluded);
  const overageMinutes = minutes - includedMinutesUsed;

  // Un forfait sans minutes incluses est du 100 % dépassement.
  const includedRateMicros =
    included > 0 ? (BigInt(input.perBusinessPriceCents) * 1_000n) / BigInt(included) : 0n;

  return (
    BigInt(includedMinutesUsed) * includedRateMicros +
    BigInt(overageMinutes) * BigInt(input.overagePerMinuteCents) * 1_000n
  );
}

export interface Margin {
  revenueMicros: bigint;
  costMicros: bigint;
  marginMicros: bigint;
  /** Points de base : 5 000 = 50 % de marge. `null` sans revenu attribué. */
  marginBasisPoints: number | null;
}

export function computeMargin(revenueMicros: bigint, costMicros: bigint): Margin {
  const marginMicros = revenueMicros - costMicros;
  return {
    revenueMicros,
    costMicros,
    marginMicros,
    marginBasisPoints:
      revenueMicros === 0n ? null : Number((marginMicros * 10_000n) / revenueMicros),
  };
}
