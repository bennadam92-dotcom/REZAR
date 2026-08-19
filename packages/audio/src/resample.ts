import { pcm16ToMulaw } from "./mulaw";

/**
 * Rééchantillonnage 24 kHz → 8 kHz.
 *
 * Les fournisseurs de synthèse vocale rendent en 24 kHz ; la téléphonie exige
 * 8 kHz. Le rapport est exactement 3, ce qui permet un filtre moyenneur sur
 * trois échantillons avant décimation.
 *
 * Ce n'est pas un filtre anti-repliement de qualité studio, mais il coupe
 * suffisamment le haut du spectre pour éviter l'aliasing audible — et sur une
 * ligne téléphonique bornée à 3,4 kHz, personne n'entendra la différence.
 * Décimer sans filtrer, en revanche, produit un sifflement très reconnaissable.
 */
const RATIO = 3;

export function resamplePcm24kTo8k(pcm24k: Buffer): Buffer {
  const inputSamples = Math.floor(pcm24k.length / 2);
  const outputSamples = Math.floor(inputSamples / RATIO);
  const out = Buffer.alloc(outputSamples * 2);

  for (let i = 0; i < outputSamples; i += 1) {
    const base = i * RATIO;
    const sum =
      pcm24k.readInt16LE(base * 2) +
      pcm24k.readInt16LE((base + 1) * 2) +
      pcm24k.readInt16LE((base + 2) * 2);
    out.writeInt16LE(Math.max(-32_768, Math.min(32_767, Math.round(sum / RATIO))), i * 2);
  }

  return out;
}

/** Chaîne complète : PCM 24 kHz du synthétiseur → μ-law 8 kHz pour Twilio. */
export function pcm24kToMulaw8k(pcm24k: Buffer): Uint8Array {
  return pcm16ToMulaw(resamplePcm24kTo8k(pcm24k));
}
