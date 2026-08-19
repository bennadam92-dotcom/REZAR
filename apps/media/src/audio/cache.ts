import type { ObjectStore } from "@rezar/storage";

/**
 * Cache mémoire des audios pré-rendus.
 *
 * Clé de stockage indexée par version de configuration : publier une nouvelle
 * version change la clé, donc invalide le cache sans purge explicite.
 *
 * Le cache est partagé par toutes les sessions d'une machine Fly : le premier
 * appel d'un commerce paie l'aller-retour vers R2, les suivants lisent en
 * mémoire. Sur un commerce actif, l'accueil part en microsecondes.
 */

const MAX_ENTRIES = 200;

export class AudioCache {
  private readonly entries = new Map<string, Uint8Array>();
  private readonly pending = new Map<string, Promise<Uint8Array | null>>();

  constructor(private readonly store: ObjectStore) {}

  async get(key: string): Promise<Uint8Array | null> {
    const cached = this.entries.get(key);
    if (cached) {
      // Réinsertion : la Map JavaScript conserve l'ordre d'insertion, ce qui
      // suffit à obtenir un LRU sans structure supplémentaire.
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }

    // Deux appels simultanés sur le même commerce ne doivent pas déclencher
    // deux téléchargements.
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;

    const request = this.store
      .get(key)
      .then((buffer) => {
        if (!buffer) return null;
        const frames = new Uint8Array(buffer);
        this.set(key, frames);
        return frames;
      })
      .catch(() => null)
      .finally(() => {
        this.pending.delete(key);
      });

    this.pending.set(key, request);
    return request;
  }

  set(key: string, value: Uint8Array): void {
    this.entries.set(key, value);
    while (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
