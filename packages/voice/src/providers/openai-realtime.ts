import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import type { ToolResult } from "@rezar/core";
import type {
  CostBreakdown,
  OpenSessionParams,
  SessionUsage,
  VoiceProvider,
  VoiceSession,
} from "../provider";

/**
 * Adaptateur speech-to-speech.
 *
 * Squelette : le transport, le cycle de vie et la comptabilité d'usage sont
 * posés ; le mapping complet des événements du protocole est terminé à
 * l'étape 4, avec des tests contre un serveur factice.
 *
 * Le point qui compte pour la latence : `sendAudio` ne fait aucun traitement.
 * Toute conversion de format vit ici, jamais dans le serveur média.
 */

const REALTIME_URL = "wss://api.openai.com/v1/realtime";

interface Tariff {
  /** Micro-cents par minute d'audio entrant. */
  inputAudioPerMinute: bigint;
  outputAudioPerMinute: bigint;
  /** Micro-cents par millier de tokens. */
  inputTokensPerThousand: bigint;
  outputTokensPerThousand: bigint;
  cachedTokensPerThousand: bigint;
}

/** Tarifs injectés et non codés en dur : ils changent, et la marge par appel
 *  doit rester juste sans redéploiement (docs/01 §3). */
export interface OpenAiRealtimeConfig {
  apiKey: string;
  model: string;
  tariff: Tariff;
  currency?: string;
}

class RealtimeSession implements VoiceSession {
  readonly id = randomUUID();
  private readonly usageCounters: SessionUsage = {
    durationMs: 0,
    inputAudioMs: 0,
    outputAudioMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
  };
  private readonly startedAt = Date.now();
  private closed = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly params: OpenSessionParams,
  ) {
    ws.on("message", (raw) => this.handleMessage(raw));
    ws.on("error", (err) =>
      params.handlers.onError({ code: "UPSTREAM", message: String(err), retryable: true }),
    );
    ws.on("close", (_code, reason) => {
      this.closed = true;
      params.handlers.onClose(reason.toString() || "closed");
    });
  }

  sendAudio(frame: Buffer): void {
    if (this.closed) return;
    this.usageCounters.inputAudioMs += 20;
    this.send({ type: "input_audio_buffer.append", audio: frame.toString("base64") });
  }

  commitTools(results: readonly ToolResult[]): void {
    for (const result of results) {
      this.send({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: result.callId,
          output: JSON.stringify(result.ok ? result.data : { error: result.error }),
        },
      });
    }
    this.send({ type: "response.create" });
  }

  interrupt(): void {
    this.send({ type: "response.cancel" });
  }

  async say(text: string): Promise<void> {
    this.send({
      type: "response.create",
      response: { instructions: `Dis exactement, sans rien ajouter : "${text}"` },
    });
  }

  usage(): SessionUsage {
    return { ...this.usageCounters, durationMs: Date.now() - this.startedAt };
  }

  async close(reason: string): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.ws.close(1000, reason.slice(0, 120));
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private handleMessage(raw: WebSocket.RawData): void {
    let event: { type?: string; [k: string]: unknown };
    try {
      event = JSON.parse(raw.toString()) as typeof event;
    } catch {
      this.params.handlers.onError({
        code: "PROTOCOL",
        message: "trame non-JSON",
        retryable: false,
      });
      return;
    }

    const handlers = this.params.handlers;
    switch (event["type"]) {
      case "response.output_audio.delta": {
        const delta = event["delta"];
        if (typeof delta === "string") {
          this.usageCounters.outputAudioMs += 20;
          handlers.onAudio(Buffer.from(delta, "base64"));
        }
        return;
      }
      case "input_audio_buffer.speech_started":
        handlers.onSpeechStarted();
        return;
      case "input_audio_buffer.speech_stopped":
        handlers.onSpeechStopped();
        return;
      case "response.done":
        handlers.onResponseDone();
        return;
      case "error":
        handlers.onError({
          code: "UPSTREAM",
          message: JSON.stringify(event["error"] ?? event),
          retryable: true,
        });
        return;
      default:
        // Transcriptions, appels d'outils et compteurs d'usage : étape 4.
        return;
    }
  }
}

export function createOpenAiRealtimeProvider(config: OpenAiRealtimeConfig): VoiceProvider {
  const currency = config.currency ?? "USD";

  return {
    id: "openai_realtime",

    async open(params: OpenSessionParams): Promise<VoiceSession> {
      const ws = new WebSocket(`${REALTIME_URL}?model=${encodeURIComponent(config.model)}`, {
        headers: { Authorization: `Bearer ${config.apiKey}` },
      });

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("délai d'ouverture de session dépassé")),
          params.connectTimeoutMs ?? 3_000,
        );
        ws.once("open", () => {
          clearTimeout(timer);
          resolve();
        });
        ws.once("error", (err) => {
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });

      ws.send(
        JSON.stringify({
          type: "session.update",
          session: {
            type: "realtime",
            instructions: params.prompt,
            audio: {
              input: {
                format: { type: "audio/pcmu" },
                turn_detection: {
                  type: "server_vad",
                  silence_duration_ms: params.voice.silenceThresholdMs ?? 200,
                },
              },
              output: { format: { type: "audio/pcmu" }, voice: params.voice.voiceId },
            },
            tools: params.tools.map((t) => ({
              type: "function",
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            })),
          },
        }),
      );

      return new RealtimeSession(ws, params);
    },

    estimateCost(usage: SessionUsage): CostBreakdown {
      const perMinute = (ms: number, rate: bigint): bigint =>
        (BigInt(Math.round(ms)) * rate) / 60_000n;
      const perThousand = (tokens: number, rate: bigint): bigint =>
        (BigInt(Math.round(tokens)) * rate) / 1_000n;

      // En speech-to-speech, STT et TTS ne sont pas facturés séparément : on
      // impute l'audio entrant au STT et l'audio sortant au TTS pour que la
      // ventilation reste comparable d'un fournisseur à l'autre.
      const sttMicros = perMinute(usage.inputAudioMs, config.tariff.inputAudioPerMinute);
      const ttsMicros = perMinute(usage.outputAudioMs, config.tariff.outputAudioPerMinute);
      const llmMicros =
        perThousand(usage.inputTokens, config.tariff.inputTokensPerThousand) +
        perThousand(usage.outputTokens, config.tariff.outputTokensPerThousand) +
        perThousand(usage.cachedTokens, config.tariff.cachedTokensPerThousand);

      return {
        sttMicros,
        ttsMicros,
        llmMicros,
        totalMicros: sttMicros + ttsMicros + llmMicros,
        currency,
      };
    },
  };
}
