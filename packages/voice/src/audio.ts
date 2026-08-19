/** Constantes du transport audio Twilio Media Streams. */
export const SAMPLE_RATE_HZ = 8_000;
export const FRAME_MS = 20;
/** μ-law : 1 octet par échantillon. */
export const FRAME_BYTES = (SAMPLE_RATE_HZ / 1_000) * FRAME_MS;

export function framesToMs(frameCount: number): number {
  return frameCount * FRAME_MS;
}

export function bytesToMs(bytes: number): number {
  return (bytes / FRAME_BYTES) * FRAME_MS;
}

/** Découpe un flux en trames de 20 ms. Un fournisseur qui renvoie de gros
 *  blocs audio doit être re-trames avant d'atteindre Twilio, sinon la gigue
 *  s'entend. */
export function* chunkFrames(buffer: Buffer): Generator<Buffer> {
  for (let offset = 0; offset + FRAME_BYTES <= buffer.length; offset += FRAME_BYTES) {
    yield buffer.subarray(offset, offset + FRAME_BYTES);
  }
}
