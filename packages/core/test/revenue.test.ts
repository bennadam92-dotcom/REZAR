import { describe, expect, it } from "vitest";
import {
  bucketCalls,
  computeRecoveredRevenue,
  type CallForRevenue,
  type RevenueSettings,
} from "../src/revenue.js";

const settings: RevenueSettings = {
  averageJobValueCents: 80_000, // 800 $
  emergencyJobValueCents: 200_000, // 2 000 $
  closeRateBasisPoints: 10_000,
  countAfterHoursAsRecovered: true,
};

const call = (over: Partial<CallForRevenue> = {}): CallForRevenue => ({
  outcome: "APPOINTMENT_BOOKED",
  urgency: "STANDARD",
  isAfterHours: false,
  isRecoveredMissedCall: false,
  ...over,
});

describe("seaux disjoints", () => {
  it("ne compte jamais un appel deux fois", () => {
    // Un appel à la fois hors heures ET arrivé par renvoi : le piège classique
    // du double comptage, qui gonflerait le chiffre du rapport.
    const buckets = bucketCalls([call({ isAfterHours: true, isRecoveredMissedCall: true })]);
    expect(buckets.recoveredMissed).toBe(1);
    expect(buckets.afterHours).toBe(0);
  });

  it("donne la précédence à l'urgence", () => {
    const buckets = bucketCalls([
      call({ urgency: "EMERGENCY", isAfterHours: true, isRecoveredMissedCall: true }),
    ]);
    expect(buckets).toMatchObject({ emergency: 1, recoveredMissed: 0, afterHours: 0 });
  });
});

describe("exclusions", () => {
  it("ne compte jamais un repli après plantage comme un appel récupéré", () => {
    const result = computeRecoveredRevenue(
      [call({ outcome: "FAILED_FALLBACK", isRecoveredMissedCall: true })],
      settings,
    );
    expect(result.buckets.excluded).toBe(1);
    expect(result.recoveredRevenueCents).toBe(0);
  });

  it("exclut démarchage, abandons et appels purement informatifs", () => {
    const result = computeRecoveredRevenue(
      [
        call({ outcome: "SPAM_OR_ROBOCALL", isRecoveredMissedCall: true }),
        call({ outcome: "ABANDONED", isRecoveredMissedCall: true }),
        call({ outcome: "INFO_ONLY", isRecoveredMissedCall: true }),
        call({ outcome: "VOICEMAIL_TAKEN", isRecoveredMissedCall: true }),
      ],
      settings,
    );
    expect(result.buckets.excluded).toBe(4);
    expect(result.recoveredRevenueCents).toBe(0);
  });

  it("compte le transfert vers un humain comme une valeur captée", () => {
    const result = computeRecoveredRevenue(
      [call({ outcome: "TRANSFERRED_TO_HUMAN", isRecoveredMissedCall: true })],
      settings,
    );
    expect(result.recoveredRevenueCents).toBe(80_000);
  });
});

describe("calcul", () => {
  it("valorise les urgences au tarif d'urgence", () => {
    const result = computeRecoveredRevenue(
      [
        call({ urgency: "EMERGENCY", isRecoveredMissedCall: true }),
        call({ isRecoveredMissedCall: true }),
      ],
      settings,
    );
    expect(result.grossValueCents).toBe(200_000 + 80_000);
  });

  it("applique le taux de conversion prudent", () => {
    const result = computeRecoveredRevenue(
      [call({ isRecoveredMissedCall: true }), call({ isRecoveredMissedCall: true })],
      { ...settings, closeRateBasisPoints: 7_000 },
    );
    // 2 × 800 $ × 70 %
    expect(result.recoveredRevenueCents).toBe(112_000);
  });

  it("respecte le drapeau qui exclut les appels hors heures", () => {
    const calls = [call({ isAfterHours: true }), call({ isRecoveredMissedCall: true })];
    expect(computeRecoveredRevenue(calls, settings).countedCalls).toBe(2);
    expect(
      computeRecoveredRevenue(calls, { ...settings, countAfterHoursAsRecovered: false })
        .countedCalls,
    ).toBe(1);
  });

  it("ignore les appels captés pendant les heures d'ouverture", () => {
    const result = computeRecoveredRevenue([call(), call()], settings);
    expect(result.buckets.duringHours).toBe(2);
    expect(result.recoveredRevenueCents).toBe(0);
  });

  it("borne un taux de conversion aberrant plutôt que de gonfler le chiffre", () => {
    const result = computeRecoveredRevenue([call({ isRecoveredMissedCall: true })], {
      ...settings,
      closeRateBasisPoints: 50_000,
    });
    expect(result.recoveredRevenueCents).toBe(80_000);
  });
});
