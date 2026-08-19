import { describe, expect, it } from "vitest";
import {
  authorizedAmountsCents,
  disclosePrice,
  findServices,
  type ServiceRecord,
} from "../src/service-match";

const service = (over: Partial<ServiceRecord> = {}): ServiceRecord => ({
  id: "s1",
  name: "Débouchage de drain",
  description: "Drain bouché, refoulement d'égout",
  keywords: ["drain", "bouché", "égout"],
  priceDisclosure: "RANGE_ONLY",
  priceMinCents: 15_000,
  priceMaxCents: 30_000,
  priceNote: "avant taxes, déplacement en sus",
  durationMinutes: 60,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 15,
  isEmergencyEligible: true,
  isBookable: true,
  ...over,
});

describe("recherche de service", () => {
  const catalogue = [
    service(),
    service({ id: "s2", name: "Remplacement de chauffe-eau", keywords: ["chauffe-eau", "eau chaude"], description: null }),
    service({ id: "s3", name: "Inspection par caméra", keywords: ["caméra"], description: null }),
  ];

  it("trouve par mot-clé", () => {
    expect(findServices(catalogue, "mon drain est bouché")[0]?.service.id).toBe("s1");
  });

  it("ignore les accents", () => {
    expect(findServices(catalogue, "plus d'eau chaude, le chauffe eau coule")[0]?.service.id).toBe(
      "s2",
    );
  });

  it("ne retourne rien pour une demande hors catalogue", () => {
    expect(findServices(catalogue, "réparer ma toiture")).toEqual([]);
  });

  it("ignore les mots trop courts pour être discriminants", () => {
    expect(findServices(catalogue, "un le de")).toEqual([]);
  });

  it("classe la correspondance exacte en premier", () => {
    expect(findServices(catalogue, "Inspection par caméra")[0]?.service.id).toBe("s3");
  });
});

describe("divulgation de prix", () => {
  it("ne sort AUCUN montant quand la politique du service l'interdit", () => {
    const result = disclosePrice(service({ priceDisclosure: "NEVER" }), { allowPriceQuotes: true });
    expect(result).toEqual({ kind: "NONE", reason: "POLICY" });
    expect(JSON.stringify(result)).not.toMatch(/\d{4,}/);
  });

  it("l'interrupteur du commerce écrase la politique du service", () => {
    // Le réglage le plus restrictif gagne toujours.
    expect(
      disclosePrice(service({ priceDisclosure: "EXACT_ALLOWED", priceMinCents: 9_900, priceMaxCents: 9_900 }), {
        allowPriceQuotes: false,
      }),
    ).toEqual({ kind: "NONE", reason: "POLICY" });
  });

  it("donne la fourchette complète en mode RANGE_ONLY", () => {
    expect(disclosePrice(service(), { allowPriceQuotes: true })).toEqual({
      kind: "RANGE",
      minCents: 15_000,
      maxCents: 30_000,
      note: "avant taxes, déplacement en sus",
    });
  });

  it("refuse une fourchette à une seule borne", () => {
    // Avec une seule borne, l'agent prononcerait de fait un prix ferme —
    // exactement ce que RANGE_ONLY cherche à empêcher.
    expect(
      disclosePrice(service({ priceMaxCents: null }), { allowPriceQuotes: true }),
    ).toEqual({ kind: "NONE", reason: "RANGE_INCOMPLETE" });
  });

  it("donne un montant ferme uniquement quand c'est explicitement permis", () => {
    expect(
      disclosePrice(
        service({ priceDisclosure: "EXACT_ALLOWED", priceMinCents: 9_900, priceMaxCents: 9_900 }),
        { allowPriceQuotes: true },
      ),
    ).toMatchObject({ kind: "EXACT", amountCents: 9_900 });
  });

  it("signale l'absence de prix configuré plutôt que d'en inventer un", () => {
    expect(
      disclosePrice(service({ priceMinCents: null, priceMaxCents: null }), {
        allowPriceQuotes: true,
      }),
    ).toEqual({ kind: "NONE", reason: "NO_PRICE_SET" });
  });
});

describe("montants autorisés", () => {
  it("alimente la détection a posteriori avec les deux bornes", () => {
    expect(authorizedAmountsCents(disclosePrice(service(), { allowPriceQuotes: true }))).toEqual([
      15_000, 30_000,
    ]);
  });

  it("n'autorise aucun montant quand rien n'est divulgué", () => {
    expect(
      authorizedAmountsCents(disclosePrice(service(), { allowPriceQuotes: false })),
    ).toEqual([]);
  });
});
