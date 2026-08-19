import type { ToolCall, ToolDefinition, ToolResult } from "@rezar/core";

/**
 * Frontière fournisseur.
 *
 * Trois choix volontaires (docs/02-flux-appel.md §9) :
 *
 * 1. L'audio est en μ-law 8 kHz, le format de Twilio. Un fournisseur qui exige
 *    du PCM 24 kHz convertit dans son propre adaptateur, pas dans le cœur.
 * 2. `estimateCost` fait partie du contrat. La marge par appel est une exigence
 *    produit : un fournisseur qu'on ne sait pas facturer ne se branche pas.
 * 3. Aucune notion de « message » ni d'« historique ». Passer du
 *    speech-to-speech à un pipeline STT → LLM → TTS ne change pas cette
 *    interface, seulement son implémentation.
 */

export interface VoiceSettings {
  voiceId: string;
  /** Réglages propres au fournisseur : vitesse, chaleur, stabilité. */
  raw?: Record<string, unknown>;
  /** Sensibilité de la détection de fin de parole, en millisecondes.
   *  Le poste de latence le plus lourd, et le seul réellement réglable. */
  silenceThresholdMs?: number;
}

export interface TranscriptChunk {
  speaker: "CALLER" | "AGENT";
  text: string;
  startMs: number;
  endMs: number;
  confidence?: number;
  isFinal: boolean;
  locale?: string;
}

export interface VoiceError {
  code: "AUTH" | "RATE_LIMIT" | "UPSTREAM" | "PROTOCOL" | "TIMEOUT" | "UNKNOWN";
  message: string;
  /** Une reconnexion a-t-elle une chance d'aboutir ? Pilote le chien de garde
   *  de reconnexion unique du serveur média. */
  retryable: boolean;
}

export interface SessionUsage {
  durationMs: number;
  inputAudioMs: number;
  outputAudioMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface CostBreakdown {
  sttMicros: bigint;
  ttsMicros: bigint;
  llmMicros: bigint;
  totalMicros: bigint;
  currency: string;
}

export interface VoiceSessionHandlers {
  /** Audio sortant, μ-law 8 kHz, trames de 20 ms. */
  onAudio(frame: Buffer): void;
  onTranscript(chunk: TranscriptChunk): void;
  /** L'appelant s'est mis à parler : déclenche le `clear` Twilio (barge-in). */
  onSpeechStarted(): void;
  onSpeechStopped(): void;
  onToolCall(call: ToolCall): void;
  /** Le modèle a fini de parler : sert à mesurer la latence perçue. */
  onResponseDone(): void;
  onError(error: VoiceError): void;
  onClose(reason: string): void;
}

export interface OpenSessionParams {
  prompt: string;
  tools: readonly ToolDefinition[];
  voice: VoiceSettings;
  locales: readonly string[];
  handlers: VoiceSessionHandlers;
  /** Coupe la session si le fournisseur ne répond pas à l'ouverture. */
  connectTimeoutMs?: number;
}

export interface VoiceSession {
  readonly id: string;
  /** Audio entrant, μ-law 8 kHz, trames de 20 ms. */
  sendAudio(frame: Buffer): void;
  /** Rend les résultats d'outils au modèle et relance sa réponse. */
  commitTools(results: readonly ToolResult[]): void;
  /** Interrompt la génération en cours (barge-in). */
  interrupt(): void;
  /** Fait prononcer un texte imposé : phrases d'excuse et de secours. */
  say(text: string): Promise<void>;
  usage(): SessionUsage;
  close(reason: string): Promise<void>;
}

export interface VoiceProvider {
  readonly id: string;
  open(params: OpenSessionParams): Promise<VoiceSession>;
  estimateCost(usage: SessionUsage): CostBreakdown;
}
