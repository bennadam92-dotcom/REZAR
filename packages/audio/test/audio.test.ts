import { describe, expect, it } from "vitest";
import {
  MULAW_SILENCE,
  mulawDecodeSample,
  mulawEncodeSample,
  mulawToPcm16,
  pcm16ToMulaw,
} from "../src/mulaw";
import { encodeStereoWav, readWavHeader, wavHeader } from "../src/wav";
import { DualChannelRecorder } from "../src/recorder";
import { pcm24kToMulaw8k, resamplePcm24kTo8k } from "../src/resample";

describe("μ-law", () => {
  it("fait un aller-retour exact sur 255 des 256 valeurs", () => {
    // L'aller-retour octet → PCM → octet doit être l'identité, sinon
    // l'enregistrement se dégrade à chaque passe de conversion.
    const drifting: number[] = [];
    for (let byte = 0; byte < 256; byte += 1) {
      if (mulawEncodeSample(mulawDecodeSample(byte)) !== byte) drifting.push(byte);
    }
    // 0x7F est le « zéro négatif » : G.711 a deux codes pour zéro, et
    // l'encodeur canonise vers 0xFF. C'est une propriété du format.
    expect(drifting).toEqual([0x7f]);
    expect(mulawDecodeSample(0x7f)).toBe(0);
    expect(mulawEncodeSample(0)).toBe(0xff);
  });

  it("code le silence sur 0xFF, pas sur 0x00", () => {
    // 0x00 décode vers l'amplitude maximale : remplir un canal de zéros
    // produirait un grésillement continu au lieu du silence.
    expect(MULAW_SILENCE).toBe(0xff);
    expect(mulawDecodeSample(0xff)).toBe(0);
    expect(Math.abs(mulawDecodeSample(0x00))).toBeGreaterThan(30_000);
  });

  it("écrête plutôt que de boucler sur une amplitude excessive", () => {
    // Sans écrêtage, un dépassement se replierait en bruit blanc audible.
    expect(mulawDecodeSample(mulawEncodeSample(40_000))).toBeGreaterThan(30_000);
    expect(mulawDecodeSample(mulawEncodeSample(-40_000))).toBeLessThan(-30_000);
  });

  it("préserve le signe", () => {
    expect(mulawDecodeSample(mulawEncodeSample(1_000))).toBeGreaterThan(0);
    expect(mulawDecodeSample(mulawEncodeSample(-1_000))).toBeLessThan(0);
  });

  it("reste proche de l'échantillon d'origine", () => {
    for (const value of [0, 100, 1_000, 8_000, -500, -12_000]) {
      const roundTrip = mulawDecodeSample(mulawEncodeSample(value));
      // μ-law garantit environ 8 % d'erreur relative dans sa plage utile.
      expect(Math.abs(roundTrip - value)).toBeLessThanOrEqual(Math.abs(value) * 0.1 + 40);
    }
  });

  it("convertit des tampons entiers", () => {
    // 0x7F volontairement exclu : c'est le zéro négatif, canonisé en 0xFF.
    const source = new Uint8Array([0x00, 0x3c, 0xff, 0x80]);
    const pcm = mulawToPcm16(source);
    expect(pcm).toHaveLength(8);
    expect(Array.from(pcm16ToMulaw(pcm))).toEqual(Array.from(source));
  });
});

describe("WAV", () => {
  it("écrit un entête conforme", () => {
    const header = wavHeader(16_000, { channels: 2 });
    expect(header.toString("ascii", 0, 4)).toBe("RIFF");
    expect(header.toString("ascii", 8, 12)).toBe("WAVE");
    expect(header.readUInt32LE(4)).toBe(36 + 16_000);
    expect(header.readUInt16LE(22)).toBe(2);
    expect(header.readUInt32LE(24)).toBe(8_000);
    // Débit = 8000 × 2 canaux × 2 octets
    expect(header.readUInt32LE(28)).toBe(32_000);
  });

  it("produit un fichier relisible avec la bonne durée", () => {
    // Une seconde d'audio à 8 kHz.
    const left = new Uint8Array(8_000).fill(MULAW_SILENCE);
    const right = new Uint8Array(8_000).fill(MULAW_SILENCE);
    const info = readWavHeader(encodeStereoWav(left, right));
    expect(info).toMatchObject({ channels: 2, sampleRate: 8_000, bitsPerSample: 16 });
    expect(info.durationSeconds).toBe(1);
  });

  it("complète le canal le plus court par du silence", () => {
    const wav = encodeStereoWav(new Uint8Array(1_600).fill(0x40), new Uint8Array(160).fill(0x40));
    expect(readWavHeader(wav).durationSeconds).toBeCloseTo(0.2, 5);
    // Dernier échantillon du canal droit : silence numérique.
    expect(wav.readInt16LE(wav.length - 2)).toBe(0);
  });

  it("refuse un tampon qui n'est pas un WAV", () => {
    expect(() => readWavHeader(Buffer.from("pas du wav"))).toThrow(/pas un fichier WAV/);
  });
});

describe("enregistreur bicanal", () => {
  const frame = (value: number): Uint8Array => new Uint8Array(160).fill(value);

  it("aligne la piste agent sur l'horloge de l'appelant", () => {
    const recorder = new DualChannelRecorder();
    // 5 trames d'appelant (100 ms) avant que l'agent ne dise un mot.
    for (let i = 0; i < 5; i += 1) recorder.pushInbound(frame(0x40));
    recorder.pushOutbound(frame(0x50));

    const result = recorder.finish();
    const info = readWavHeader(result.wav);
    expect(info.durationSeconds).toBeCloseTo(6 * 0.02, 5);

    // Les 5 premières trames du canal droit doivent être silencieuses : sans
    // l'alignement, la voix de l'agent démarrerait 100 ms trop tôt.
    const data = result.wav.subarray(44);
    for (let i = 0; i < 5 * 160; i += 1) {
      expect(data.readInt16LE(i * 4 + 2)).toBe(0);
    }
    expect(data.readInt16LE(5 * 160 * 4 + 2)).not.toBe(0);
  });

  it("n'insère du silence qu'une fois, pas à chaque trame", () => {
    const recorder = new DualChannelRecorder();
    recorder.pushInbound(frame(0x40));
    recorder.pushOutbound(frame(0x50));
    recorder.pushOutbound(frame(0x50));

    // 1 trame de rattrapage + 2 de contenu. La seconde trame agent suit
    // directement la première : réaligner à chaque fois étirerait la piste.
    const result = recorder.finish();
    expect(result.outboundFrames).toBe(3);

    const data = result.wav.subarray(44);
    expect(data.readInt16LE(0 * 4 + 2)).toBe(0);
    expect(data.readInt16LE(160 * 4 + 2)).not.toBe(0);
    expect(data.readInt16LE(320 * 4 + 2)).not.toBe(0);
  });

  it("s'arrête au plafond mémoire plutôt que de tuer l'appel", () => {
    const recorder = new DualChannelRecorder({ maxBytesPerChannel: 320 });
    for (let i = 0; i < 10; i += 1) recorder.pushInbound(frame(0x40));

    expect(recorder.isTruncated).toBe(true);
    // Deux trames acceptées, la troisième dépasse.
    expect(recorder.finish().inboundFrames).toBe(2);
    expect(recorder.finish().truncated).toBe(true);
  });

  it("produit un WAV valide même sans aucun audio", () => {
    const result = new DualChannelRecorder().finish();
    expect(readWavHeader(result.wav).durationSeconds).toBe(0);
    expect(result.truncated).toBe(false);
  });

  it("compte les trames de chaque canal", () => {
    const recorder = new DualChannelRecorder();
    for (let i = 0; i < 3; i += 1) recorder.pushInbound(frame(0x40));
    recorder.pushOutbound(frame(0x50));
    const result = recorder.finish();
    expect(result.inboundFrames).toBe(3);
    // 3 trames de silence de rattrapage + 1 de contenu.
    expect(result.outboundFrames).toBe(4);
  });
});

describe("rééchantillonnage 24 kHz → 8 kHz", () => {
  const pcm = (samples: number[]): Buffer => {
    const buffer = Buffer.alloc(samples.length * 2);
    samples.forEach((value, i) => buffer.writeInt16LE(value, i * 2));
    return buffer;
  };

  it("divise le nombre d'échantillons par trois", () => {
    const out = resamplePcm24kTo8k(pcm(new Array<number>(300).fill(1_000)));
    expect(out.length / 2).toBe(100);
  });

  it("préserve un signal constant", () => {
    const out = resamplePcm24kTo8k(pcm(new Array<number>(30).fill(5_000)));
    for (let i = 0; i < out.length / 2; i += 1) {
      expect(out.readInt16LE(i * 2)).toBe(5_000);
    }
  });

  it("moyenne au lieu de décimer sèchement", () => {
    // Décimer sans filtrer prendrait 3000 ; la moyenne donne 2000 et évite
    // le sifflement d'aliasing.
    const out = resamplePcm24kTo8k(pcm([3_000, 2_000, 1_000]));
    expect(out.readInt16LE(0)).toBe(2_000);
  });

  it("écrête plutôt que de boucler", () => {
    const out = resamplePcm24kTo8k(pcm([32_767, 32_767, 32_767]));
    expect(out.readInt16LE(0)).toBe(32_767);
  });

  it("ignore une queue incomplète", () => {
    expect(resamplePcm24kTo8k(pcm([1, 2, 3, 4])).length / 2).toBe(1);
    expect(resamplePcm24kTo8k(pcm([1, 2])).length).toBe(0);
  });

  it("produit du μ-law jouable par Twilio", () => {
    const out = pcm24kToMulaw8k(pcm(new Array<number>(480).fill(0)));
    // 480 échantillons à 24 kHz = 160 à 8 kHz = une trame de 20 ms.
    expect(out).toHaveLength(160);
    expect(Array.from(out).every((b) => b === MULAW_SILENCE)).toBe(true);
  });
});
