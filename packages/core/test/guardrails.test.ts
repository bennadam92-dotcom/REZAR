import { describe, expect, it } from "vitest";
import {
  checkPriceGuardrail,
  detectEscalationRequest,
  extractMoneyMentionsCents,
  normalizeForMatch,
} from "../src/guardrails.js";

const KEYWORDS = ["parler à quelqu'un", "un humain", "une vraie personne", "urgence"];

describe("détection d'escalade", () => {
  it("trouve le mot-clé écrit normalement", () => {
    expect(detectEscalationRequest("je veux parler à quelqu'un", KEYWORDS)?.keyword).toBe(
      "parler à quelqu'un",
    );
  });

  it("résiste aux accents manquants et aux apostrophes typographiques", () => {
    // La transcription temps réel produit les deux formes.
    expect(detectEscalationRequest("je veux parler a quelqu’un svp", KEYWORDS)).not.toBeNull();
    expect(detectEscalationRequest("PARLER À QUELQU'UN", KEYWORDS)).not.toBeNull();
  });

  it("gère les espaces multiples et les sauts de ligne", () => {
    expect(detectEscalationRequest("parler   à\n quelqu'un", KEYWORDS)).not.toBeNull();
  });

  it("retourne le mot-clé le plus précoce, pour un horodatage juste", () => {
    const hit = detectEscalationRequest("c'est une urgence, je veux un humain", KEYWORDS);
    expect(hit?.keyword).toBe("urgence");
  });

  it("ne se déclenche pas sans mot-clé", () => {
    expect(detectEscalationRequest("j'aimerais un rendez-vous mardi", KEYWORDS)).toBeNull();
  });
});

describe("extraction des montants", () => {
  it.each([
    ["ça coûte 300 $", 30_000],
    ["ça coûte 300$", 30_000],
    ["c'est $300", 30_000],
    ["environ 300 dollars", 30_000],
    ["1 250,50 $", 125_050],
    ["1,250.50 $", 125_050],
  ])("%s → %i cents", (text, expected) => {
    expect(extractMoneyMentionsCents(text)).toContain(expected);
  });

  it("ne voit pas de montant là où il n'y en a pas", () => {
    expect(extractMoneyMentionsCents("on passe mardi vers 14 h")).toEqual([]);
  });
});

describe("garde-fou tarifaire", () => {
  it("signale tout montant quand la politique interdit les prix", () => {
    const violations = checkPriceGuardrail("ce sera environ 300 $", "NEVER", []);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.reason).toBe("POLICY_FORBIDS_PRICES");
  });

  it("laisse passer un montant explicitement autorisé", () => {
    expect(checkPriceGuardrail("entre 150 $ et 300 $", "RANGE_ONLY", [15_000, 30_000])).toEqual([]);
  });

  it("signale un montant inventé hors de la fourchette autorisée", () => {
    const violations = checkPriceGuardrail("ce sera 275 $", "RANGE_ONLY", [15_000, 30_000]);
    expect(violations).toEqual([{ amountCents: 27_500, reason: "AMOUNT_NOT_AUTHORIZED" }]);
  });

  it("ne signale rien quand l'agent ne parle pas d'argent", () => {
    expect(checkPriceGuardrail("je vous propose mardi 9 h", "NEVER", [])).toEqual([]);
  });
});

describe("normalisation", () => {
  it("est idempotente", () => {
    const once = normalizeForMatch("  Déjà   VU’s  ");
    expect(normalizeForMatch(once)).toBe(once);
  });
});
