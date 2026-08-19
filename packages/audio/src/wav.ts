import { mulawToPcm16 } from "./mulaw";

/**
 * Écriture WAV.
 *
 * Deux canaux séparés — appelant à gauche, agent à droite — plutôt qu'un
 * mixage mono. C'est ce qui permet, à la réécoute, de savoir qui parlait, et
 * de repérer les chevauchements quand l'agent coupe l'appelant.
 */

export const SAMPLE_RATE_HZ = 8_000;

export interface WavOptions {
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
}

export function wavHeader(dataByteLength: number, options: WavOptions = {}): Buffer {
  const sampleRate = options.sampleRate ?? SAMPLE_RATE_HZ;
  const channels = options.channels ?? 2;
  const bitsPerSample = options.bitsPerSample ?? 16;
  const blockAlign = (channels * bitsPerSample) / 8;

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataByteLength, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // taille du bloc fmt, PCM
  header.writeUInt16LE(1, 20); // format PCM entier
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataByteLength, 40);
  return header;
}

/**
 * Entrelace deux canaux μ-law en un WAV stéréo PCM 16 bits.
 *
 * Les canaux peuvent être de longueurs différentes — l'agent parle moins que
 * la ligne n'est ouverte. Le plus court est complété par du silence.
 */
export function encodeStereoWav(left: Uint8Array, right: Uint8Array): Buffer {
  const frames = Math.max(left.length, right.length);
  const leftPcm = mulawToPcm16(left);
  const rightPcm = mulawToPcm16(right);

  const data = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i += 1) {
    data.writeInt16LE(i * 2 < leftPcm.length ? leftPcm.readInt16LE(i * 2) : 0, i * 4);
    data.writeInt16LE(i * 2 < rightPcm.length ? rightPcm.readInt16LE(i * 2) : 0, i * 4 + 2);
  }

  return Buffer.concat([wavHeader(data.length, { channels: 2 }), data]);
}

export function encodeMonoWav(samples: Uint8Array): Buffer {
  const pcm = mulawToPcm16(samples);
  return Buffer.concat([wavHeader(pcm.length, { channels: 1 }), pcm]);
}

export interface WavInfo {
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataByteLength: number;
  durationSeconds: number;
}

/** Lecture de l'entête, pour vérifier ce qu'on a réellement écrit. */
export function readWavHeader(buffer: Buffer): WavInfo {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error("ce n'est pas un fichier WAV");
  }
  const channels = buffer.readUInt16LE(22);
  const sampleRate = buffer.readUInt32LE(24);
  const bitsPerSample = buffer.readUInt16LE(34);
  const dataByteLength = buffer.readUInt32LE(40);
  const blockAlign = (channels * bitsPerSample) / 8;

  return {
    channels,
    sampleRate,
    bitsPerSample,
    dataByteLength,
    durationSeconds: dataByteLength / (sampleRate * blockAlign),
  };
}
