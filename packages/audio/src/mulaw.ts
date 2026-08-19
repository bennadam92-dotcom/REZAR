/**
 * G.711 μ-law — le format de Twilio Media Streams.
 *
 * 8 000 Hz, un octet par échantillon. Tables construites une fois au
 * chargement : la conversion tourne sur le chemin audio d'un appel en cours,
 * 50 fois par seconde et par canal.
 */

const BIAS = 0x84;

/** Silence μ-law. Ce n'est PAS 0x00 : 0x00 décode vers l'amplitude maximale
 *  négative. Remplir un canal de zéros produirait un grésillement continu. */
export const MULAW_SILENCE = 0xff;

/** Bornes supérieures des huit segments, table G.711. L'encodage travaille
 *  sur 14 bits (l'échantillon décalé de 2), d'où un écrêtage à 8159 et non
 *  32635 — dériver la formule « à la main » donne un encodeur qui semble
 *  plausible et code le silence sur 0xE7 au lieu de 0xFF. */
const SEGMENT_END = [0x3f, 0x7f, 0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff, 0x1fff];
const CLIP_14BIT = 8_159;
const BIAS_14BIT = BIAS >> 2;

/** Table de décodage précalculée : 256 entrées, aucune arithmétique à chaud. */
const DECODE_TABLE = new Int16Array(256);
for (let byte = 0; byte < 256; byte += 1) {
  const u = ~byte & 0xff;
  let t = ((u & 0x0f) << 3) + BIAS;
  t <<= (u & 0x70) >> 4;
  DECODE_TABLE[byte] = (u & 0x80) !== 0 ? BIAS - t : t - BIAS;
}

export function mulawDecodeSample(byte: number): number {
  return DECODE_TABLE[byte & 0xff] ?? 0;
}

export function mulawEncodeSample(pcm: number): number {
  let value = Math.max(-32_768, Math.min(32_767, Math.round(pcm))) >> 2;

  // Le signe est porté par le masque de complément, pas par un bit ajouté :
  // c'est ce qui rend l'aller-retour octet → PCM → octet exact.
  let mask: number;
  if (value < 0) {
    value = -value;
    mask = 0x7f;
  } else {
    mask = 0xff;
  }

  if (value > CLIP_14BIT) value = CLIP_14BIT;
  value += BIAS_14BIT;

  let segment = 8;
  for (let i = 0; i < 8; i += 1) {
    if (value <= (SEGMENT_END[i] as number)) {
      segment = i;
      break;
    }
  }
  if (segment >= 8) return 0x7f ^ mask;

  return (((segment << 4) | ((value >> (segment + 1)) & 0x0f)) ^ mask) & 0xff;
}

/** μ-law → PCM 16 bits signé, petit-boutiste. */
export function mulawToPcm16(mulaw: Uint8Array): Buffer {
  const pcm = Buffer.allocUnsafe(mulaw.length * 2);
  for (let i = 0; i < mulaw.length; i += 1) {
    pcm.writeInt16LE(DECODE_TABLE[mulaw[i] as number] ?? 0, i * 2);
  }
  return pcm;
}

export function pcm16ToMulaw(pcm: Buffer): Uint8Array {
  const out = new Uint8Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = mulawEncodeSample(pcm.readInt16LE(i * 2));
  }
  return out;
}
