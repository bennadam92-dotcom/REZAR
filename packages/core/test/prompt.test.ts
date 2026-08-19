import { describe, expect, it } from "vitest";
import { compileSystemPrompt, type PromptInput } from "../src/prompt.js";

const base: PromptInput = {
  businessName: "Plomberie Tremblay",
  vertical: "plomberie",
  timezone: "America/Toronto",
  locales: ["fr-CA", "en-CA"],
  serviceNames: ["Débouchage", "Chauffe-eau"],
  serviceAreaSummary: "Rive-Sud de Montréal",
  openingHoursSummary: "Lundi au vendredi, 8 h à 17 h",
  knowledge: [],
  persona: null,
  allowPriceQuotes: false,
  allowCommitments: false,
  forbiddenTopics: [],
  uncertaintyFallbackText: null,
  collectAddress: true,
  collectEmail: false,
  bookingEnabled: true,
  transferEnabled: true,
};

describe("compilation du prompt", () => {
  it("est déterministe : même entrée, même empreinte", () => {
    expect(compileSystemPrompt(base).hash).toBe(compileSystemPrompt(base).hash);
  });

  it("change d'empreinte dès qu'une règle change", () => {
    expect(compileSystemPrompt({ ...base, allowPriceQuotes: true }).hash).not.toBe(
      compileSystemPrompt(base).hash,
    );
  });

  it("n'expose aucun montant : les prix passent par l'outil", () => {
    const { prompt } = compileSystemPrompt(base);
    expect(prompt).toMatch(/lookup_service/);
    expect(prompt).not.toMatch(/\d+\s*\$/);
  });

  it("interdit explicitement les montants quand la politique le veut", () => {
    expect(compileSystemPrompt(base).prompt).toMatch(/Ne donne JAMAIS de montant/);
  });

  it("intègre les interdits de la base de connaissances", () => {
    const { prompt } = compileSystemPrompt({
      ...base,
      knowledge: [
        { type: "FORBIDDEN_CLAIM", answer: "ne jamais promettre une intervention le jour même", priority: 100 },
      ],
    });
    expect(prompt).toMatch(/INTERDIT : ne jamais promettre une intervention le jour même/);
  });

  it("tronque les entrées basses avant les interdits", () => {
    const filler = Array.from({ length: 40 }, (_, i) => ({
      type: "FAQ" as const,
      question: `Question ${i}`,
      answer: "x".repeat(400),
      priority: 500,
    }));
    const { prompt, droppedKnowledgeCount } = compileSystemPrompt({
      ...base,
      maxKnowledgeChars: 1_000,
      knowledge: [
        ...filler,
        { type: "FORBIDDEN_CLAIM", answer: "aucun devis ferme au téléphone", priority: 900 },
      ],
    });
    expect(droppedKnowledgeCount).toBeGreaterThan(0);
    // L'interdit survit même avec la pire priorité et un budget minuscule.
    expect(prompt).toMatch(/aucun devis ferme au téléphone/);
  });

  it("adapte les consignes quand la réservation est désactivée", () => {
    const { prompt } = compileSystemPrompt({ ...base, bookingEnabled: false });
    expect(prompt).toMatch(/take_message/);
    expect(prompt).not.toMatch(/book_appointment/);
  });
});
