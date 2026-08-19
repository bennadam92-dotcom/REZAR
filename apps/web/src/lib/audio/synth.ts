import { pcm24kToMulaw8k } from "@rezar/audio";

export interface SpeechSynthesizer {
  readonly id: string;
  /** Rend un texte en μ-law 8 kHz, prêt pour Twilio. */
  synthesize(text: string, voiceId: string): Promise<Uint8Array>;
}

export function defaultSynthesizer(): SpeechSynthesizer | null {
  const apiKey = process.env["OPENAI_API_KEY"];
  if (!apiKey) return null;

  return {
    id: "openai_tts",

    async synthesize(text: string, voiceId: string): Promise<Uint8Array> {
      const response = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: process.env["OPENAI_TTS_MODEL"] ?? "gpt-4o-mini-tts",
          voice: voiceId,
          input: text,
          // PCM brut à 24 kHz : la téléphonie exige 8 kHz, on rééchantillonne.
          response_format: "pcm",
        }),
      });

      if (!response.ok) {
        throw new Error(`synthèse ${response.status} : ${await response.text()}`);
      }
      return pcm24kToMulaw8k(Buffer.from(await response.arrayBuffer()));
    },
  };
}
