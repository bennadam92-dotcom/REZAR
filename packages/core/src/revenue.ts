/** Calcul du revenu récupéré — le chiffre qui empêche l'annulation.
 *
 *  Deux règles de crédibilité, appliquées ici et pas ailleurs :
 *
 *  1. Un appel n'est jamais compté deux fois. Les seaux sont disjoints, par
 *     ordre de précédence stricte.
 *  2. Un appel qui a échoué n'est jamais compté. Un repli vers la boîte vocale
 *     après un plantage de l'IA n'est pas un contrat sauvé. */

export type CallOutcome =
  | "APPOINTMENT_BOOKED"
  | "QUALIFIED_LEAD"
  | "TRANSFERRED_TO_HUMAN"
  | "VOICEMAIL_TAKEN"
  | "INFO_ONLY"
  | "SPAM_OR_ROBOCALL"
  | "ABANDONED"
  | "FAILED_FALLBACK"
  | "UNKNOWN";

/** Seules ces issues traduisent une intention commerciale effectivement captée. */
const VALUE_BEARING: ReadonlySet<CallOutcome> = new Set<CallOutcome>([
  "APPOINTMENT_BOOKED",
  "QUALIFIED_LEAD",
  "TRANSFERRED_TO_HUMAN",
]);

export interface CallForRevenue {
  outcome: CallOutcome;
  urgency?: "EMERGENCY" | "URGENT" | "STANDARD" | "LOW" | null;
  isAfterHours: boolean;
  isRecoveredMissedCall: boolean;
}

export interface RevenueBuckets {
  /** Urgences captées : valorisées au tarif d'urgence. */
  emergency: number;
  /** Arrivés par renvoi sur non-réponse ou occupation : auraient sonné dans le vide. */
  recoveredMissed: number;
  /** Hors heures, sans renvoi : personne n'aurait décroché. */
  afterHours: number;
  /** Captés pendant les heures d'ouverture : hors calcul, affichés séparément. */
  duringHours: number;
  /** Comptés dans aucun seau : échecs, démarchage, abandons. */
  excluded: number;
}

/** Précédence : urgence > renvoi récupéré > hors heures. Un appel ne peut
 *  appartenir qu'à un seul seau. */
export function bucketCalls(calls: readonly CallForRevenue[]): RevenueBuckets {
  const buckets: RevenueBuckets = {
    emergency: 0,
    recoveredMissed: 0,
    afterHours: 0,
    duringHours: 0,
    excluded: 0,
  };

  for (const call of calls) {
    if (!VALUE_BEARING.has(call.outcome)) {
      buckets.excluded += 1;
      continue;
    }
    if (call.urgency === "EMERGENCY") buckets.emergency += 1;
    else if (call.isRecoveredMissedCall) buckets.recoveredMissed += 1;
    else if (call.isAfterHours) buckets.afterHours += 1;
    else buckets.duringHours += 1;
  }

  return buckets;
}

export interface RevenueSettings {
  averageJobValueCents: number;
  emergencyJobValueCents?: number | null;
  /** 10000 = 100 %. Pondération prudente : annoncer un chiffre invraisemblable
   *  décrédibilise tout le rapport. */
  closeRateBasisPoints: number;
  countAfterHoursAsRecovered: boolean;
}

export interface RevenueBreakdown {
  buckets: RevenueBuckets;
  countedCalls: number;
  grossValueCents: number;
  /** Après application du taux de conversion. C'est le chiffre du rapport. */
  recoveredRevenueCents: number;
}

export function computeRecoveredRevenue(
  calls: readonly CallForRevenue[],
  settings: RevenueSettings,
): RevenueBreakdown {
  const buckets = bucketCalls(calls);
  const emergencyValue = settings.emergencyJobValueCents ?? settings.averageJobValueCents;

  let countedCalls = buckets.emergency + buckets.recoveredMissed;
  let grossValueCents =
    buckets.emergency * emergencyValue + buckets.recoveredMissed * settings.averageJobValueCents;

  if (settings.countAfterHoursAsRecovered) {
    countedCalls += buckets.afterHours;
    grossValueCents += buckets.afterHours * settings.averageJobValueCents;
  }

  const rate = clampBasisPoints(settings.closeRateBasisPoints);
  return {
    buckets,
    countedCalls,
    grossValueCents,
    recoveredRevenueCents: Math.round((grossValueCents * rate) / 10_000),
  };
}

function clampBasisPoints(bp: number): number {
  if (!Number.isFinite(bp)) return 10_000;
  return Math.min(10_000, Math.max(0, Math.round(bp)));
}
