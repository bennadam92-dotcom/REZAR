import { MULAW_SILENCE } from "./mulaw";
import { encodeStereoWav } from "./wav";

/**
 * Enregistreur bicanal aligné sur l'horloge de l'appel.
 *
 * Le problème que ça règle : les deux flux n'arrivent pas au même rythme.
 * Twilio envoie une trame de 20 ms en continu, même pendant les silences — le
 * canal appelant est donc une horloge fiable. L'agent, lui, ne produit de
 * l'audio que lorsqu'il parle. Concaténer naïvement les deux ferait dériver la
 * piste agent de plusieurs minutes sur un appel de six.
 *
 * On indexe donc la piste agent sur la position de la piste appelante, en
 * comblant avec du silence.
 *
 * L'audio est conservé en μ-law (1 octet par échantillon) et non en PCM 16 :
 * moitié moins de mémoire pendant l'appel, et la conversion se fait une seule
 * fois à la fin. Un appel de 10 minutes occupe 9,6 Mo au lieu de 19,2.
 */

export interface RecorderOptions {
  /** Au-delà, l'enregistrement s'arrête et l'appel est marqué tronqué. Un
   *  appel en cours ne doit jamais mourir d'un manque de mémoire. */
  maxBytesPerChannel?: number;
  /** Octets par trame de 20 ms à 8 kHz. */
  frameBytes?: number;
}

export interface RecordingResult {
  wav: Buffer;
  durationSeconds: number;
  truncated: boolean;
  inboundFrames: number;
  outboundFrames: number;
}

const DEFAULT_MAX_BYTES = 8_000 * 60 * 12; // 12 minutes de marge

export class DualChannelRecorder {
  private readonly inbound: number[][] = [];
  private readonly outbound: number[][] = [];
  private inboundLength = 0;
  private outboundLength = 0;
  private truncated = false;

  private readonly maxBytes: number;
  private readonly frameBytes: number;

  constructor(options: RecorderOptions = {}) {
    this.maxBytes = options.maxBytesPerChannel ?? DEFAULT_MAX_BYTES;
    this.frameBytes = options.frameBytes ?? 160;
  }

  /** Audio de l'appelant. C'est lui qui fait avancer l'horloge. */
  pushInbound(frame: Uint8Array): void {
    if (this.truncated) return;
    if (this.inboundLength + frame.length > this.maxBytes) {
      this.truncated = true;
      return;
    }
    this.inbound.push(Array.from(frame));
    this.inboundLength += frame.length;
  }

  /** Audio de l'agent. Aligné sur la position courante de l'appelant. */
  pushOutbound(frame: Uint8Array): void {
    if (this.truncated) return;
    if (this.outboundLength + frame.length > this.maxBytes) {
      this.truncated = true;
      return;
    }

    // Comble le retard avec du silence pour que les deux pistes restent
    // synchrones à la réécoute.
    const gap = this.inboundLength - this.outboundLength;
    if (gap > 0) {
      this.outbound.push(new Array<number>(gap).fill(MULAW_SILENCE));
      this.outboundLength += gap;
    }

    this.outbound.push(Array.from(frame));
    this.outboundLength += frame.length;
  }

  get byteLength(): number {
    return this.inboundLength + this.outboundLength;
  }

  get isTruncated(): boolean {
    return this.truncated;
  }

  finish(): RecordingResult {
    const left = flatten(this.inbound, this.inboundLength);
    const right = flatten(this.outbound, this.outboundLength);
    const frames = Math.max(left.length, right.length);

    return {
      wav: encodeStereoWav(left, right),
      durationSeconds: frames / 8_000,
      truncated: this.truncated,
      inboundFrames: Math.ceil(this.inboundLength / this.frameBytes),
      outboundFrames: Math.ceil(this.outboundLength / this.frameBytes),
    };
  }
}

function flatten(chunks: readonly number[][], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
