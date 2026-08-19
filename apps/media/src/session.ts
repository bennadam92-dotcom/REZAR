import type { WebSocket } from "ws";
import { DualChannelRecorder, playPaced, type PlaybackHandle } from "@rezar/audio";
import { agentAudioKey } from "@rezar/storage";
import {
  detectEscalationRequest,
  TOOL_FILLER_KEY,
  TOOL_TIMEOUT_MS,
  toolDefinitions,
  type ToolCall,
  type ToolName,
  type ToolResult,
} from "@rezar/core";
import { getVoiceProvider, type VoiceSession } from "@rezar/voice";
import { config } from "./config";
import { loadCallBundle, type CallBundle } from "./load-bundle";
import { clearBuffer, outboundMedia, type TwilioInbound } from "./protocol";
import type { StreamTokenClaims } from "./stream-token";
import { executeTool, isEndDecision, isTransferDecision } from "./tools/index";
import { AudioCache } from "./audio/cache";
import { storeRecording } from "./recording/uploader";
import { objectStore } from "./storage";
import { TranscriptWriter } from "./transcript-writer";

/**
 * Une session = un appel.
 *
 * Les trois choses qui rendent ce fichier délicat, et pourquoi elles sont là :
 *
 * 1. **L'accueil part avant que la session vocale soit prête.** Il est
 *    pré-rendu en audio et mis en cache par version de configuration. Sans ça,
 *    l'appelant entend 300 à 800 ms de silence au décrochage — la pire
 *    impression de tout l'appel (docs/02 §3).
 * 2. **L'escalade est détectée ici, pas par le modèle.** Une recherche de
 *    chaîne sur chaque segment de transcription de l'appelant. « Je veux
 *    parler à quelqu'un » ne dépend pas de la bonne volonté d'un modèle.
 * 3. **Les chiens de garde ne font jamais raccrocher.** Quand ils se
 *    déclenchent, ils ferment le flux : Twilio invoque alors l'`action` du
 *    `<Connect>`, et l'appelant est transféré ou tombe sur la boîte vocale.
 */
/** Temps laissé à l'agent pour prononcer sa phrase d'annonce avant que le
 *  flux ne soit coupé. Trop court, l'appelant est transféré en pleine phrase ;
 *  trop long, il attend en silence. */
const ANNOUNCE_GRACE_MS = 2_500;

/** Un seul cache par machine Fly : le premier appel d'un commerce paie
 *  l'aller-retour vers R2, les suivants lisent en mémoire. */
const audioCache = new AudioCache(objectStore());

export class CallSession {
  private readonly startedAt = Date.now();
  private streamSid = "";
  private voice: VoiceSession | null = null;
  private bundle: CallBundle | null = null;
  private transcripts: TranscriptWriter | null = null;

  private callerText = "";
  private bargeInCount = 0;
  private reconnectUsed = false;
  private closing = false;
  private lastAgentAudioAt = Date.now();
  private lastCallerAudioAt = Date.now();
  private lastCallerSpeechEndedAt: number | null = null;
  private readonly recorder = new DualChannelRecorder();
  private playback: PlaybackHandle | null = null;
  private readonly responseLatenciesMs: number[] = [];
  private watchdogTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly ws: WebSocket,
    private readonly claims: StreamTokenClaims,
  ) {}

  async run(): Promise<void> {
    this.ws.on("message", (raw) => void this.onTwilioMessage(raw.toString()));
    this.ws.on("close", () => void this.shutdown("twilio_closed"));
    this.ws.on("error", () => void this.shutdown("twilio_error"));

    this.watchdogTimer = setInterval(() => this.checkWatchdogs(), 500);
  }

  private async onTwilioMessage(raw: string): Promise<void> {
    let message: TwilioInbound;
    try {
      message = JSON.parse(raw) as TwilioInbound;
    } catch {
      return;
    }

    switch (message.event) {
      case "start":
        this.streamSid = message.streamSid;
        await this.bootstrap();
        return;
      case "media": {
        this.lastCallerAudioAt = Date.now();
        const frame = Buffer.from(message.media.payload, "base64");
        this.recorder.pushInbound(frame);
        this.voice?.sendAudio(frame);
        return;
      }
      case "stop":
        await this.shutdown("caller_hangup");
        return;
      default:
        return;
    }
  }

  /** Démarrage. L'ordre est délibéré : l'accueil part AVANT l'ouverture de la
   *  session vocale, qui se fait en parallèle. */
  private async bootstrap(): Promise<void> {
    this.bundle = await loadCallBundle(this.claims);
    this.transcripts = new TranscriptWriter(this.claims, this.startedAt);

    // 1. L'accueil pré-rendu, immédiatement. Il porte l'annonce
    //    d'enregistrement en première phrase : jouée avant tout traitement,
    //    et sans coût de latence puisqu'elle occupe le démarrage de session.
    void this.playCachedAudio("greeting");
    await this.bundle.markRecordingAnnounced();

    // 2. La session vocale, pendant que l'accueil se joue.
    await this.openVoiceSession();
  }

  private async openVoiceSession(): Promise<void> {
    const bundle = this.bundle;
    if (!bundle) return;

    const provider = getVoiceProvider(config.voiceProviderId);
    this.voice = await provider.open({
      prompt: bundle.compiledPrompt,
      tools: toolDefinitions({
        booking: bundle.agent.bookingEnabled,
        transfer: bundle.agent.transferEnabled,
      }),
      voice: {
        voiceId: bundle.agent.voiceId,
        silenceThresholdMs: 200,
      },
      locales: bundle.locales,
      connectTimeoutMs: 3_000,
      handlers: {
        onAudio: (frame) => {
          this.lastAgentAudioAt = Date.now();
          this.recorder.pushOutbound(frame);
          if (this.lastCallerSpeechEndedAt !== null) {
            this.responseLatenciesMs.push(Date.now() - this.lastCallerSpeechEndedAt);
            this.lastCallerSpeechEndedAt = null;
          }
          this.sendToTwilio(outboundMedia(this.streamSid, frame));
        },
        onSpeechStarted: () => {
          // Barge-in : vider le tampon Twilio est ce qui rend l'interruption
          // audible. Sans ce message, l'agent continue de parler.
          this.bargeInCount += 1;
          // Couper l'accueil pré-rendu AVANT de vider le tampon : sinon le
          // lecteur continue d'alimenter Twilio et l'appelant n'est pas entendu.
          this.playback?.cancel();
          this.sendToTwilio(clearBuffer(this.streamSid));
          this.voice?.interrupt();
          void bundle.logEvent("BARGE_IN", this.elapsedMs());
        },
        onSpeechStopped: () => {
          this.lastCallerSpeechEndedAt = Date.now();
        },
        onTranscript: (chunk) => {
          this.transcripts?.push(chunk);
          if (chunk.speaker === "CALLER" && chunk.isFinal) {
            this.callerText += ` ${chunk.text}`;
            void this.checkEscalationKeywords();
          }
        },
        onResponseDone: () => undefined,
        onToolCall: (call) => void this.dispatchTool(call),
        onError: (error) => void this.onVoiceError(error.retryable),
        onClose: () => void this.onVoiceError(true),
      },
    });
  }

  /** Couche 2 des garde-fous : interception déterministe. */
  private async checkEscalationKeywords(): Promise<void> {
    const bundle = this.bundle;
    if (!bundle || this.closing) return;

    const hit = detectEscalationRequest(this.callerText, bundle.agent.escalationKeywords);
    if (!hit) return;

    await bundle.logEvent("ESCALATION_REQUESTED", this.elapsedMs(), { keyword: hit.keyword });
    // Le transfert n'est pas proposé au modèle : il est exécuté.
    await this.dispatchTool({
      id: `escalation:${Date.now()}`,
      name: "transfer_to_human",
      rawArguments: JSON.stringify({ reason: `mot-clé : ${hit.keyword}`, urgency: "URGENT" }),
    });
  }

  private async dispatchTool(call: ToolCall): Promise<void> {
    const bundle = this.bundle;
    if (!bundle) return;

    const timeout = TOOL_TIMEOUT_MS[call.name as ToolName] ?? 1_000;
    const fillerKey = TOOL_FILLER_KEY[call.name as ToolName];
    // Phrase d'attente pré-rendue : un humain fait exactement la même chose
    // en consultant son agenda.
    if (fillerKey) void this.playCachedAudio(fillerKey);

    await bundle.logEvent("TOOL_CALL_STARTED", this.elapsedMs(), { tool: call.name });
    const startedAt = Date.now();

    const result: ToolResult = await executeTool(bundle, call, timeout);

    await bundle.logEvent(
      result.ok ? "TOOL_CALL_SUCCEEDED" : "TOOL_CALL_FAILED",
      this.elapsedMs(),
      { tool: call.name, latencyMs: Date.now() - startedAt },
    );

    this.voice?.commitTools([result]);

    // Transfert et fin d'appel se terminent de la même façon : on ferme le
    // flux, et c'est la route de repli qui produit le TwiML. Un seul code
    // compose des numéros, donc un seul code à avoir raison.
    if (isTransferDecision(result)) {
      // Laisse à l'agent le temps d'annoncer le transfert avant de couper.
      setTimeout(() => void this.shutdown("agent_transfer"), ANNOUNCE_GRACE_MS);
      return;
    }
    if (isEndDecision(result)) {
      setTimeout(() => void this.shutdown("agent_ended"), ANNOUNCE_GRACE_MS);
    }
  }

  /** Chien de garde de reconnexion : un seul essai, borné. Au-delà, on ferme
   *  le flux et Twilio bascule sur le repli — l'appelant n'entend rien
   *  d'anormal, il est transféré. */
  private async onVoiceError(retryable: boolean): Promise<void> {
    if (this.closing) return;

    if (!retryable || this.reconnectUsed) {
      await this.playCachedAudio("filler.apology");
      await this.shutdown("voice_provider_failed");
      return;
    }

    this.reconnectUsed = true;
    await this.bundle?.logEvent("MEDIA_STREAM_CLOSED", this.elapsedMs(), { reconnect: true });

    const deadline = Date.now() + config.watchdogs.reconnectBudgetMs;
    try {
      await this.openVoiceSession();
      if (Date.now() > deadline) throw new Error("reconnexion trop lente");
    } catch {
      await this.shutdown("voice_reconnect_failed");
    }
  }

  private checkWatchdogs(): void {
    if (this.closing) return;
    const now = Date.now();

    if (now - this.startedAt > config.watchdogs.maxCallMs) {
      void this.shutdown("max_duration");
      return;
    }
    if (this.voice && now - this.lastAgentAudioAt > config.watchdogs.agentSilenceMs) {
      void this.onVoiceError(true);
      return;
    }
    if (now - this.lastCallerAudioAt > config.watchdogs.callerSilenceMs * 3) {
      void this.shutdown("caller_silent");
    }
  }

  private sendToTwilio(payload: string): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(payload);
  }

  /**
   * Diffuse un clip pré-rendu, cadencé et interruptible.
   *
   * Un clip absent n'est pas une erreur : l'agent parlera simplement de
   * lui-même. Faire échouer un appel parce qu'une phrase d'attente n'a pas été
   * synthétisée serait absurde.
   */
  private async playCachedAudio(clipName: string): Promise<void> {
    const bundle = this.bundle;
    if (!bundle || this.closing || !this.streamSid) return;

    const key = agentAudioKey({
      agencyId: bundle.agencyId,
      agentConfigVersionId: bundle.agentConfigVersionId,
      clipName,
    });

    const frames = await audioCache.get(key);
    if (!frames) return;

    // Une nouvelle lecture annule la précédente : deux clips simultanés se
    // superposeraient dans l'oreille de l'appelant.
    this.playback?.cancel();
    this.playback = playPaced(frames, (frame) => {
      const chunk = Buffer.from(frame);
      this.recorder.pushOutbound(chunk);
      this.sendToTwilio(outboundMedia(this.streamSid, chunk));
    });

    await this.playback.done;
  }

  private elapsedMs(): number {
    return Date.now() - this.startedAt;
  }

  async shutdown(reason: string): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);

    this.playback?.cancel();
    const usage = this.voice?.usage() ?? null;
    const cost = usage ? getVoiceProvider(config.voiceProviderId).estimateCost(usage) : null;
    await this.voice?.close(reason);
    await this.transcripts?.flush();
    this.transcripts?.dispose();

    await this.bundle?.finalize({
      reason,
      bargeInCount: this.bargeInCount,
      medianResponseLatencyMs: median(this.responseLatenciesMs),
      usage,
      cost,
    });

    // L'enregistrement part APRÈS la finalisation de l'appel : si le dépôt
    // échoue, l'appel reste consultable avec sa transcription et son résumé.
    await this.persistRecording();

    if (this.ws.readyState === this.ws.OPEN) this.ws.close(1000, reason.slice(0, 120));
  }

  private async persistRecording(): Promise<void> {
    const bundle = this.bundle;
    if (!bundle || bundle.recordingMode === "DISABLED") return;

    const masterKey = process.env["RECORDING_MASTER_KEY"];
    if (!masterKey) return;

    try {
      const result = this.recorder.finish();
      await storeRecording({
        ctx: bundle.ctx,
        store: objectStore(),
        masterKeyBase64: masterKey,
        encryptionKeyId: process.env["RECORDING_KMS_KEY_ID"] ?? "local",
        callId: bundle.callId,
        startedAt: new Date(bundle.callStartedAtMs),
        retentionDays: bundle.recordingRetentionDays,
        recording: result,
      });

      if (result.truncated) {
        await bundle.logEvent("MEDIA_STREAM_CLOSED", this.elapsedMs(), {
          recordingTruncated: true,
        });
      }
    } catch (error) {
      // Un enregistrement perdu ne doit jamais faire échouer un appel réussi.
      await bundle.logEvent("MEDIA_STREAM_CLOSED", this.elapsedMs(), {
        recordingError: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}
