import { describe, expect, it } from "vitest";
import {
  checkServiceArea,
  distanceKm,
  normalizePostal,
  type ServiceAreaRule,
} from "../src/service-area";

const area = (over: Partial<ServiceAreaRule> = {}): ServiceAreaRule => ({
  id: "a1",
  label: "Rive-Sud",
  postalPrefixes: [],
  cities: [],
  centerLatitude: null,
  centerLongitude: null,
  radiusKm: null,
  isServed: true,
  travelFeeCents: null,
  ...over,
});

describe("codes postaux", () => {
  it("ignore la casse et les espaces", () => {
    const areas = [area({ postalPrefixes: ["J4B", "J4C"] })];
    for (const postalCode of ["j4b 5h2", "J4B5H2", "  J4b-5H2 "]) {
      expect(checkServiceArea(areas, { postalCode })).toMatchObject({ served: true });
    }
  });

  it("refuse un préfixe hors zone", () => {
    expect(
      checkServiceArea([area({ postalPrefixes: ["J4B"] })], { postalCode: "H2X 1Y4" }),
    ).toEqual({ served: false, reason: "OUT_OF_AREA" });
  });

  it("normalise de façon idempotente", () => {
    expect(normalizePostal(normalizePostal("j4b 5h2"))).toBe("J4B5H2");
  });
});

describe("villes", () => {
  it("ignore les accents et la casse", () => {
    const areas = [area({ cities: ["Montréal", "Longueuil"] })];
    expect(checkServiceArea(areas, { city: "MONTREAL" })).toMatchObject({ served: true });
    expect(checkServiceArea(areas, { city: "montreal" })).toMatchObject({ served: true });
  });

  it("n'accepte pas une correspondance partielle", () => {
    // « Montréal-Est » n'est pas « Montréal » : deux municipalités distinctes.
    expect(checkServiceArea([area({ cities: ["Montréal"] })], { city: "Montréal-Est" })).toEqual({
      served: false,
      reason: "OUT_OF_AREA",
    });
  });
});

describe("rayon", () => {
  const garage = area({ centerLatitude: 45.5017, centerLongitude: -73.5673, radiusKm: 40 });

  it("accepte à l'intérieur du rayon", () => {
    // Longueuil, ~7 km du centre de Montréal.
    expect(
      checkServiceArea([garage], { latitude: 45.5312, longitude: -73.5182 }),
    ).toMatchObject({ served: true });
  });

  it("refuse au-delà", () => {
    // Québec, ~230 km.
    expect(checkServiceArea([garage], { latitude: 46.8139, longitude: -71.208 })).toEqual({
      served: false,
      reason: "OUT_OF_AREA",
    });
  });

  it("calcule une distance plausible", () => {
    expect(distanceKm(45.5017, -73.5673, 46.8139, -71.208)).toBeGreaterThan(220);
    expect(distanceKm(45.5017, -73.5673, 46.8139, -71.208)).toBeLessThan(240);
  });

  it("donne zéro pour deux fois le même point", () => {
    expect(distanceKm(45.5, -73.5, 45.5, -73.5)).toBe(0);
  });
});

describe("priorités", () => {
  it("fait gagner l'exclusion sur l'inclusion", () => {
    // Tout Montréal, sauf l'île Bizard.
    const areas = [
      area({ id: "big", cities: ["Montréal"], isServed: true }),
      area({ id: "hole", postalPrefixes: ["H9C"], isServed: false }),
    ];
    expect(checkServiceArea(areas, { city: "Montréal", postalCode: "H9C 1A1" })).toEqual({
      served: false,
      reason: "EXCLUDED",
    });
    expect(checkServiceArea(areas, { city: "Montréal", postalCode: "H2X 1Y4" })).toMatchObject({
      served: true,
      areaId: "big",
    });
  });

  it("remonte les frais de déplacement de la zone qui correspond", () => {
    expect(
      checkServiceArea([area({ cities: ["Sorel"], travelFeeCents: 5_000 })], { city: "Sorel" }),
    ).toMatchObject({ served: true, travelFeeCents: 5_000 });
  });
});

describe("adresse insuffisante", () => {
  it("ne tranche pas sans adresse : l'agent doit redemander", () => {
    expect(checkServiceArea([area({ cities: ["Montréal"] })], {})).toEqual({
      served: false,
      reason: "INSUFFICIENT_ADDRESS",
    });
    expect(checkServiceArea([area({ cities: ["Montréal"] })], { city: "   " })).toEqual({
      served: false,
      reason: "INSUFFICIENT_ADDRESS",
    });
  });
});
