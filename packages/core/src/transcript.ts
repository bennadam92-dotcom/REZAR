import { redactPii, type Redaction } from "./redaction";

/** Recomposition du texte complet à partir des segments écrits pendant
 *  l'appel. Les segments arrivent par lots de deux secondes et peuvent être
 *  désordonnés : c'est ici qu'ils redeviennent une conversation lisible. */

export interface Segment {
  speaker: "CALLER" | "AGENT" | "HUMAN_AGENT" | "SYSTEM";
  startMs: number;
  text: string;
}

export interface AssembledTranscript {
  fullText: string;
  redactedText: string;
  redactions: Redaction[];
  wordCount: number;
  callerWordCount: number;
}

const SPEAKER_LABELS: Record<Segment["speaker"], string> = {
  CALLER: "Appelant",
  AGENT: "Agent",
  HUMAN_AGENT: "Commerce",
  SYSTEM: "Système",
};

export function assembleTranscript(segments: readonly Segment[]): AssembledTranscript {
  const ordered = segments
    .filter((s) => s.text.trim().length > 0)
    .slice()
    .sort((a, b) => a.startMs - b.startMs);

  const lines: string[] = [];
  let currentSpeaker: Segment["speaker"] | null = null;
  let buffer: string[] = [];

  const flush = (): void => {
    if (currentSpeaker && buffer.length > 0) {
      lines.push(`${SPEAKER_LABELS[currentSpeaker]} : ${buffer.join(" ")}`);
    }
    buffer = [];
  };

  for (const segment of ordered) {
    // Les segments consécutifs d'un même locuteur forment un seul tour de
    // parole : « Agent : bonjour / Agent : comment puis-je aider » est
    // illisible sur une transcription de six minutes.
    if (segment.speaker !== currentSpeaker) {
      flush();
      currentSpeaker = segment.speaker;
    }
    buffer.push(segment.text.trim());
  }
  flush();

  const fullText = lines.join("\n");
  const { text: redactedText, redactions } = redactPii(fullText);

  return {
    fullText,
    redactedText,
    redactions,
    wordCount: countWords(fullText),
    callerWordCount: countWords(
      ordered
        .filter((s) => s.speaker === "CALLER")
        .map((s) => s.text)
        .join(" "),
    ),
  };
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}
