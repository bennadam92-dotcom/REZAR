import { describe, expect, it } from "vitest";
import { billableMinutes, centsToMicros, microsToCentsCeil } from "../src/money.js";

describe("argent", () => {
  it("convertit sans perte via les micro-cents", () => {
    expect(microsToCentsCeil(centsToMicros(12_345))).toBe(12_345);
  });

  it("arrondit au cent supérieur : on ne sous-facture pas une fraction", () => {
    expect(microsToCentsCeil(1n)).toBe(1);
    expect(microsToCentsCeil(1_001n)).toBe(2);
  });

  it("facture à la minute entamée", () => {
    expect(billableMinutes(1)).toBe(1);
    expect(billableMinutes(60)).toBe(1);
    expect(billableMinutes(61)).toBe(2);
    expect(billableMinutes(0)).toBe(0);
  });
});
