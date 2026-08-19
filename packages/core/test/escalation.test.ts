import { describe, expect, it } from "vitest";
import { evaluateEscalation, type EscalationRule } from "../src/escalation.js";

const rule = (over: Partial<EscalationRule> = {}): EscalationRule => ({
  id: "r1",
  name: "règle",
  priority: 100,
  isActive: true,
  matchUrgency: null,
  matchKeywords: [],
  matchServiceIds: [],
  onlyOutsideOpeningHours: false,
  onlyInsideOpeningHours: false,
  action: "TRANSFER",
  transferToStaffMemberId: null,
  transferToE164: "+15145550000",
  transferTimeoutSeconds: 20,
  fallbackAction: "VOICEMAIL",
  ...over,
});

const input = {
  urgency: "STANDARD" as const,
  callerText: "j'ai besoin d'un rendez-vous",
  serviceId: null,
  isAfterHours: false,
};

describe("évaluation des règles", () => {
  it("ne décide rien quand aucune règle ne correspond", () => {
    expect(evaluateEscalation([rule({ matchUrgency: "EMERGENCY" })], input)).toBeNull();
  });

  it("exige que TOUTES les conditions renseignées soient satisfaites", () => {
    const r = rule({ matchUrgency: "EMERGENCY", matchKeywords: ["dégât d'eau"] });
    expect(
      evaluateEscalation([r], { ...input, urgency: "EMERGENCY", callerText: "ma valve fuit" }),
    ).toBeNull();
    expect(
      evaluateEscalation([r], { ...input, urgency: "EMERGENCY", callerText: "gros dégât d'eau" }),
    ).not.toBeNull();
  });

  it("respecte la priorité, la plus basse gagne", () => {
    const decision = evaluateEscalation(
      [
        rule({ id: "b", priority: 200, action: "VOICEMAIL" }),
        rule({ id: "a", priority: 10, action: "TRANSFER" }),
      ],
      input,
    );
    expect(decision).toMatchObject({ ruleId: "a", action: "TRANSFER" });
  });

  it("départage deux règles de même priorité de façon déterministe", () => {
    const first = evaluateEscalation([rule({ id: "b" }), rule({ id: "a" })], input);
    const second = evaluateEscalation([rule({ id: "a" }), rule({ id: "b" })], input);
    expect(first?.ruleId).toBe(second?.ruleId);
  });

  it("ignore les règles désactivées", () => {
    expect(evaluateEscalation([rule({ isActive: false })], input)).toBeNull();
  });

  it("applique les conditions horaires", () => {
    const nightOnly = rule({ onlyOutsideOpeningHours: true });
    expect(evaluateEscalation([nightOnly], input)).toBeNull();
    expect(evaluateEscalation([nightOnly], { ...input, isAfterHours: true })).not.toBeNull();
  });

  it("ignore les accents dans les mots-clés", () => {
    const decision = evaluateEscalation([rule({ matchKeywords: ["dégât d'eau"] })], {
      ...input,
      callerText: "il y a un degat d’eau au sous-sol",
    });
    expect(decision?.matchedOn).toContain("keyword=dégât d'eau");
  });

  it("transmet le délai de transfert et l'action de repli", () => {
    const decision = evaluateEscalation(
      [rule({ transferTimeoutSeconds: 30, fallbackAction: "SMS_OWNER" })],
      input,
    );
    expect(decision).toMatchObject({ transferTimeoutSeconds: 30, fallbackAction: "SMS_OWNER" });
  });
});
