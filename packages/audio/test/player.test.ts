import { describe, expect, it, vi } from "vitest";
import { playPaced } from "../src/player";

/** Le lecteur cadencé est ce qui rend l'accueil pré-rendu interruptible. Sans
 *  cadencement, un `clear` Twilio viderait un tampon dont on ignore la
 *  position ; sans interruption, l'appelant parlerait dans le vide. */
describe("lecture cadencée", () => {
  const frames = (count: number): Uint8Array => new Uint8Array(count * 160).fill(0x40);

  it("envoie l'avance de sécurité immédiatement", async () => {
    vi.useFakeTimers();
    const sent: Uint8Array[] = [];
    const handle = playPaced(frames(100), (frame) => sent.push(frame));

    // 200 ms d'avance : assez pour absorber la gigue du planificateur.
    expect(sent).toHaveLength(10);
    handle.cancel();
    await handle.done;
    vi.useRealTimers();
  });

  it("envoie tout et se termine", async () => {
    const sent: Uint8Array[] = [];
    const result = await playPaced(frames(5), (frame) => sent.push(frame)).done;

    expect(result).toEqual({ completed: true, framesSent: 5 });
    expect(sent).toHaveLength(5);
    expect(sent[0]).toHaveLength(160);
  });

  it("s'arrête net à l'interruption", async () => {
    vi.useFakeTimers();
    const sent: Uint8Array[] = [];
    const handle = playPaced(frames(200), (frame) => sent.push(frame));
    const before = sent.length;

    handle.cancel();
    await vi.advanceTimersByTimeAsync(1_000);
    const result = await handle.done;

    // Rien n'est parti après l'interruption : l'appelant est entendu tout de
    // suite, pas quatre secondes plus tard.
    expect(sent.length).toBe(before);
    expect(result.completed).toBe(false);
    vi.useRealTimers();
  });

  it("gère un clip vide sans planter", async () => {
    const result = await playPaced(new Uint8Array(0), () => undefined).done;
    expect(result).toEqual({ completed: true, framesSent: 0 });
  });

  it("découpe une dernière trame incomplète", async () => {
    const sent: Uint8Array[] = [];
    // 250 octets : une trame pleine puis 90 octets.
    await playPaced(new Uint8Array(250).fill(0x40), (frame) => sent.push(frame)).done;
    expect(sent).toHaveLength(2);
    expect(sent[1]).toHaveLength(90);
  });
});
