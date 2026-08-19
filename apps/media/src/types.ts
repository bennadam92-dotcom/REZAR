export type { EscalationRule } from "@rezar/core";

/** Sous-ensemble de `SessionUsage` dont la finalisation a besoin, pour ne pas
 *  coupler le chargeur au paquet vocal. */
export interface SessionUsageLike {
  durationMs: number;
  inputAudioMs: number;
  outputAudioMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

/** Ventilation renvoyée par `VoiceProvider.estimateCost`. */
export interface VoiceCostLike {
  sttMicros: bigint;
  ttsMicros: bigint;
  llmMicros: bigint;
  currency: string;
}
