
/**
 * Lecture d'un audio pré-rendu, cadencée et interruptible.
 *
 * Deux exigences contradictoires :
 *
 * 1. **Ne pas tout envoyer d'un coup.** Twilio accepterait, mais l'appelant
 *    perdrait la possibilité d'interrompre : un `clear` viderait le tampon
 *    sans qu'on sache où l'on en était.
 * 2. **Ne pas laisser de trou.** Envoyer une trame toutes les 20 ms exactement
 *    est impossible avec un timer JavaScript ; la gigue s'entendrait.
 *
 * Compromis : on maintient une avance de 200 ms. Assez pour absorber la gigue
 * du planificateur, assez court pour qu'une interruption coupe l'agent en
 * moins d'un quart de seconde — le seuil au-delà duquel l'appelant a
 * l'impression de parler à un répondeur.
 */

const LEAD_FRAMES = 10; // 200 ms
const FRAME_MS = 20;
/** μ-law 8 kHz : 160 octets pour 20 ms. */
const FRAME_BYTES = 160;

export interface PlaybackHandle {
  /** Résolue à la fin de la lecture, ou à l'interruption. */
  done: Promise<{ completed: boolean; framesSent: number }>;
  cancel(): void;
}

export function playPaced(
  frames: Uint8Array,
  sendFrame: (frame: Uint8Array) => void,
): PlaybackHandle {
  let framesSent = 0;
  let timer: NodeJS.Timeout | null = null;
  let settle: ((result: { completed: boolean; framesSent: number }) => void) | null = null;

  const total = Math.ceil(frames.length / FRAME_BYTES);
  const startedAt = Date.now();

  const done = new Promise<{ completed: boolean; framesSent: number }>((resolve) => {
    settle = resolve;
  });

  /** Résout une seule fois, et libère toujours le timer. Une promesse qui ne
   *  se règle jamais après une interruption suspendrait l'appelant pendant que
   *  la session attend la fin d'une lecture déjà annulée. */
  const finish = (completed: boolean): void => {
    if (!settle) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const resolve = settle;
    settle = null;
    resolve({ completed, framesSent });
  };

  const pump = (): void => {
    if (!settle) return;

    // Rattrape le retard du planificateur en envoyant tout ce qui aurait dû
    // partir, plus l'avance de sécurité.
    const target = Math.min(total, Math.floor((Date.now() - startedAt) / FRAME_MS) + LEAD_FRAMES);

    while (framesSent < target) {
      const offset = framesSent * FRAME_BYTES;
      sendFrame(frames.subarray(offset, Math.min(offset + FRAME_BYTES, frames.length)));
      framesSent += 1;
    }

    if (framesSent >= total) {
      finish(true);
      return;
    }
    timer = setTimeout(pump, FRAME_MS);
  };

  pump();

  return {
    done,
    cancel(): void {
      finish(false);
    },
  };
}
