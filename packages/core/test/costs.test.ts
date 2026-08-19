import { describe, expect, it } from "vitest";
import {
  attributeRevenueMicros,
  computeCallCost,
  computeMargin,
  type CallCostInput,
} from "../src/costs";

const tariff = {
  telephonyPerMinute: 850n, // 0,0085 $ la minute
  transferPerMinute: 1_300n,
  smsPerSegment: 790n,
  storagePerGbMonth: 1_500n,
};

const input = (over: Partial<CallCostInput> = {}): CallCostInput => ({
  billableSeconds: 180,
  transferSeconds: 0,
  smsSegments: 2,
  recordingBytes: 1_073_741_824 / 1_000, // ~1 Mo
  recordingRetentionDays: 90,
  voice: { sttMicros: 12_000n, ttsMicros: 18_000n, llmMicros: 6_400n },
  tariff,
  llmTokens: { input: 4_200, output: 900, cached: 3_000 },
  ...over,
});

describe("coût d'un appel", () => {
  it("facture la téléphonie à la minute entamée", () => {
    expect(computeCallCost(input({ billableSeconds: 61 })).telephonyMicros).toBe(2n * 850n);
    expect(computeCallCost(input({ billableSeconds: 60 })).telephonyMicros).toBe(850n);
    expect(computeCallCost(input({ billableSeconds: 1 })).telephonyMicros).toBe(850n);
  });

  it("ne facture rien pour un appel de durée nulle", () => {
    expect(computeCallCost(input({ billableSeconds: 0 })).telephonyMicros).toBe(0n);
  });

  it("ignore les durées négatives plutôt que de créditer", () => {
    expect(computeCallCost(input({ billableSeconds: -30 })).telephonyMicros).toBe(0n);
  });

  it("somme tous les postes", () => {
    const cost = computeCallCost(input());
    const expected =
      cost.telephonyMicros +
      cost.transferMicros +
      cost.sttMicros +
      cost.ttsMicros +
      cost.llmMicros +
      cost.smsMicros +
      cost.storageMicros;
    expect(cost.totalCostMicros).toBe(expected);
  });

  it("proratise le stockage à la durée de rétention", () => {
    const short = computeCallCost(input({ recordingRetentionDays: 30 }));
    const long = computeCallCost(input({ recordingRetentionDays: 365 }));
    expect(long.storageMicros).toBeGreaterThan(short.storageMicros);
  });

  it("facture la jambe de transfert séparément", () => {
    const cost = computeCallCost(input({ transferSeconds: 200 }));
    expect(cost.transferMicros).toBe(4n * 1_300n);
  });
});

describe("attribution du revenu", () => {
  const plan = {
    perBusinessPriceCents: 12_000, // 120 $ par commerce et par mois
    includedMinutesPerBusiness: 300,
    overagePerMinuteCents: 45,
  };

  it("valorise une minute incluse au prorata du forfait", () => {
    const micros = attributeRevenueMicros({
      ...plan,
      billableSeconds: 60,
      minutesUsedBeforeCall: 0,
    });
    // 120 $ / 300 min = 0,40 $ la minute = 40 cents = 40 000 micro-cents
    expect(micros).toBe(40_000n);
  });

  it("valorise au tarif de dépassement une fois le forfait épuisé", () => {
    const micros = attributeRevenueMicros({
      ...plan,
      billableSeconds: 120,
      minutesUsedBeforeCall: 300,
    });
    expect(micros).toBe(2n * 45n * 1_000n);
  });

  it("répartit un appel à cheval sur la bascule", () => {
    // 299 minutes déjà consommées, appel de 3 minutes : 1 incluse, 2 en dépassement.
    const micros = attributeRevenueMicros({
      ...plan,
      billableSeconds: 180,
      minutesUsedBeforeCall: 299,
    });
    expect(micros).toBe(40_000n + 2n * 45n * 1_000n);
  });

  it("traite un forfait sans minutes incluses comme 100 % dépassement", () => {
    const micros = attributeRevenueMicros({
      ...plan,
      includedMinutesPerBusiness: 0,
      billableSeconds: 120,
      minutesUsedBeforeCall: 0,
    });
    expect(micros).toBe(2n * 45n * 1_000n);
  });

  it("n'attribue rien à un appel de durée nulle", () => {
    expect(
      attributeRevenueMicros({ ...plan, billableSeconds: 0, minutesUsedBeforeCall: 0 }),
    ).toBe(0n);
  });
});

describe("marge", () => {
  it("calcule la marge en points de base", () => {
    expect(computeMargin(100_000n, 40_000n)).toMatchObject({
      marginMicros: 60_000n,
      marginBasisPoints: 6_000,
    });
  });

  it("rend une marge négative quand l'appel coûte plus qu'il ne rapporte", () => {
    const margin = computeMargin(10_000n, 30_000n);
    expect(margin.marginMicros).toBe(-20_000n);
    expect(margin.marginBasisPoints).toBeLessThan(0);
  });

  it("ne divise pas par zéro sans revenu attribué", () => {
    expect(computeMargin(0n, 5_000n).marginBasisPoints).toBeNull();
  });
});
