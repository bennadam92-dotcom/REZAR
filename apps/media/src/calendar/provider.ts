import type { BusyInterval } from "@rezar/core";

/**
 * Source de plages occupées.
 *
 * Même principe que `VoiceProvider` : l'agenda est derrière une frontière.
 * L'agenda interne (nos propres rendez-vous) et les agendas externes se
 * consomment exactement de la même façon.
 */
export interface BusySource {
  readonly id: string;
  readonly label: string;
  /** Doit respecter `signal` : une source lente ne bloque pas l'appel. */
  fetchBusy(range: { fromMs: number; toMs: number }, signal: AbortSignal): Promise<BusyInterval[]>;
}

export interface BusyCollection {
  busy: BusyInterval[];
  /** Sources absentes du résultat : jeton expiré, panne, délai dépassé. La
   *  disponibilité annoncée est alors incomplète, et l'agent doit le dire. */
  degradedSources: string[];
}

/**
 * Agrège toutes les sources, chacune sous son propre délai.
 *
 * Une source qui tombe ne fait jamais échouer la recherche : on propose des
 * créneaux sur ce qu'on sait, et on signale que la confirmation suivra. Un
 * appelant à qui l'on ne propose rien est un appelant perdu ; un appelant à
 * qui l'on propose un créneau « à confirmer » est un rendez-vous.
 */
export async function collectBusy(
  sources: readonly BusySource[],
  range: { fromMs: number; toMs: number },
  timeoutMs: number,
): Promise<BusyCollection> {
  const results = await Promise.all(
    sources.map(async (source) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return { id: source.id, busy: await source.fetchBusy(range, controller.signal) };
      } catch {
        return { id: source.id, busy: null };
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  const busy: BusyInterval[] = [];
  const degradedSources: string[] = [];
  for (const result of results) {
    if (result.busy === null) degradedSources.push(result.id);
    else busy.push(...result.busy);
  }
  return { busy, degradedSources };
}
