import { describe, expect, it } from "vitest";
import { assembleTranscript, type Segment } from "../src/transcript";

const seg = (speaker: Segment["speaker"], startMs: number, text: string): Segment => ({
  speaker,
  startMs,
  text,
});

describe("recomposition", () => {
  it("remet les segments dans l'ordre chronologique", () => {
    const result = assembleTranscript([
      seg("CALLER", 2_000, "mon drain est bouché"),
      seg("AGENT", 0, "Bonjour, Plomberie Tremblay"),
    ]);
    expect(result.fullText).toBe(
      "Agent : Bonjour, Plomberie Tremblay\nAppelant : mon drain est bouché",
    );
  });

  it("regroupe les segments consécutifs d'un même locuteur", () => {
    // Les lots de deux secondes découpent une phrase : sans regroupement, une
    // transcription de six minutes est illisible.
    const result = assembleTranscript([
      seg("AGENT", 0, "Bonjour,"),
      seg("AGENT", 500, "comment puis-je vous aider ?"),
      seg("CALLER", 2_000, "j'ai un problème"),
    ]);
    expect(result.fullText.split("\n")).toHaveLength(2);
    expect(result.fullText).toContain("Agent : Bonjour, comment puis-je vous aider ?");
  });

  it("ignore les segments vides", () => {
    expect(assembleTranscript([seg("AGENT", 0, "   "), seg("CALLER", 1, "allo")]).fullText).toBe(
      "Appelant : allo",
    );
  });

  it("rend une transcription vide sans planter", () => {
    expect(assembleTranscript([])).toMatchObject({ fullText: "", wordCount: 0 });
  });
});

describe("expurgation intégrée", () => {
  it("produit une version expurgée en plus du texte complet", () => {
    const result = assembleTranscript([
      seg("CALLER", 0, "je paie avec le 4539578763621486"),
    ]);
    expect(result.fullText).toContain("4539578763621486");
    expect(result.redactedText).toContain("[carte masquée]");
    expect(result.redactedText).not.toContain("4539578763621486");
    expect(result.redactions).toHaveLength(1);
  });
});

describe("comptage", () => {
  it("compte séparément les mots de l'appelant", () => {
    const result = assembleTranscript([
      seg("AGENT", 0, "bonjour comment allez vous"),
      seg("CALLER", 1, "bien merci"),
    ]);
    expect(result.callerWordCount).toBe(2);
    expect(result.wordCount).toBeGreaterThan(result.callerWordCount);
  });
});
