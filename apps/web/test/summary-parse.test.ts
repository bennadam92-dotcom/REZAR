import { describe, expect, it } from "vitest";
import { parseSummary } from "../src/lib/summary/openai";

/** Un modèle respecte rarement un schéma à 100 %, même avec un format imposé.
 *  Ces cas viennent tous de sorties réellement observables. */
describe("normalisation de la sortie du modèle", () => {
  it("accepte une réponse conforme", () => {
    const result = parseSummary(
      JSON.stringify({
        summary: "Ligne 1\nLigne 2",
        intent: "prise de rendez-vous",
        urgency: "URGENT",
        lead: { name: "Julie", phoneE164: "+15145558888", city: "Longueuil" },
      }),
    );
    expect(result).toMatchObject({ urgency: "URGENT", intent: "prise de rendez-vous" });
    expect(result.lead.name).toBe("Julie");
  });

  it("tronque un résumé trop long à trois lignes", () => {
    const result = parseSummary(
      JSON.stringify({ summary: "a\nb\nc\nd\ne", lead: {} }),
    );
    expect(result.summary.split("\n")).toHaveLength(3);
  });

  it("supprime les lignes vides du résumé", () => {
    expect(parseSummary(JSON.stringify({ summary: "a\n\n\nb", lead: {} })).summary).toBe("a\nb");
  });

  it("ramène une urgence hors domaine à STANDARD", () => {
    expect(parseSummary(JSON.stringify({ urgency: "TRÈS URGENT", lead: {} })).urgency).toBe(
      "STANDARD",
    );
    expect(parseSummary(JSON.stringify({ urgency: "urgent", lead: {} })).urgency).toBe("URGENT");
  });

  it("convertit en null les faux remplissages du modèle", () => {
    // Un modèle écrit volontiers « non communiqué » plutôt que null.
    const result = parseSummary(
      JSON.stringify({
        lead: { name: "non communiqué", city: "N/A", addressLine1: "  ", phoneE164: "null" },
      }),
    );
    expect(result.lead).toMatchObject({
      name: null,
      city: null,
      addressLine1: null,
      phoneE164: null,
    });
  });

  it("survit à un objet lead absent", () => {
    expect(parseSummary(JSON.stringify({ summary: "x" })).lead.name).toBeNull();
  });

  it("ignore un type inattendu plutôt que de le propager", () => {
    expect(parseSummary(JSON.stringify({ lead: { name: 42 } })).lead.name).toBeNull();
  });
});
