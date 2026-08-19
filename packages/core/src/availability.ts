import {
  nextIsoDate,
  windowsForDate,
  zonedParts,
  zonedTimeToUtc,
  type HoursException,
  type OpeningWindow,
} from "./hours";

/**
 * Génération de créneaux.
 *
 * Fonction pure : les heures d'ouverture, la durée du service et les plages
 * occupées entrent, les créneaux libres sortent. Aucune base, aucun réseau,
 * aucune horloge implicite — c'est ce qui rend testable la partie du système
 * qui produit des rendez-vous réels.
 *
 * Les tampons avant et après comptent dans l'occupation mais PAS dans le
 * créneau annoncé à l'appelant : un plombier a besoin de 15 minutes de route,
 * l'appelant n'a pas à le savoir.
 *
 * Règle des tampons : la marge s'applique à TOUTE intervention du commerce,
 * pas seulement au créneau candidat. Un rendez-vous existant de 11 h à 12 h
 * avec 15 minutes de battement occupe donc réellement jusqu'à 12 h 15. Ne
 * padder que le candidat produisait des créneaux collés au précédent, et donc
 * des retards en cascade sur la journée du technicien.
 */

export interface BusyInterval {
  startMs: number;
  endMs: number;
}

export type PartOfDay = "MORNING" | "AFTERNOON" | "EVENING" | "ANY";

export interface SlotRequest {
  /** Instant le plus tôt envisageable, généralement « maintenant ». */
  fromMs: number;
  toMs: number;
  timezone: string;
  openingHours: readonly OpeningWindow[];
  exceptions: readonly HoursException[];
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  busy: readonly BusyInterval[];
  limit: number;
  /** Pas de la grille proposée. 30 minutes se dit bien au téléphone. */
  granularityMinutes?: number;
  /** Délai minimum avant le premier créneau : on ne propose pas « dans
   *  10 minutes » à quelqu'un qui doit encore se déplacer. */
  leadTimeMinutes?: number;
  partOfDay?: PartOfDay;
  /** Garde-fou : jamais plus de N jours explorés, même si la fenêtre est large. */
  maxDaysScanned?: number;
}

export interface Slot {
  startMs: number;
  endMs: number;
  isoDate: string;
  minutesOfDay: number;
}

const PART_OF_DAY_RANGES: Record<Exclude<PartOfDay, "ANY">, [number, number]> = {
  MORNING: [0, 12 * 60],
  AFTERNOON: [12 * 60, 17 * 60],
  EVENING: [17 * 60, 24 * 60],
};

export function generateSlots(request: SlotRequest): Slot[] {
  const granularity = request.granularityMinutes ?? 30;
  const leadTime = request.leadTimeMinutes ?? 60;
  const maxDays = request.maxDaysScanned ?? 21;

  const earliestMs = request.fromMs + leadTime * 60_000;
  if (earliestMs >= request.toMs || request.durationMinutes <= 0 || request.limit <= 0) {
    return [];
  }

  const merged = mergeBusy(padBusy(request.busy, request.bufferBeforeMinutes, request.bufferAfterMinutes));
  const slots: Slot[] = [];

  let isoDate = zonedParts(new Date(earliestMs), request.timezone).isoDate;
  const lastIsoDate = zonedParts(new Date(request.toMs), request.timezone).isoDate;

  for (let day = 0; day <= maxDays; day += 1) {
    if (slots.length >= request.limit) break;

    const dayStart = zonedTimeToUtc(isoDate, 0, request.timezone);
    // Une date locale sans minuit (fuseau exotique) : on passe au jour suivant
    // plutôt que d'inventer un créneau.
    const dayOfWeek =
      dayStart !== null ? zonedParts(dayStart, request.timezone).dayOfWeek : -1;

    for (const window of windowsForDate(
      isoDate,
      dayOfWeek,
      request.openingHours,
      request.exceptions,
    )) {
      const firstStart = ceilToGranularity(window.opensAtMin, granularity);

      for (
        let minutes = firstStart;
        minutes + request.durationMinutes <= window.closesAtMin;
        minutes += granularity
      ) {
        if (slots.length >= request.limit) break;
        if (!matchesPartOfDay(minutes, request.partOfDay)) continue;

        const start = zonedTimeToUtc(isoDate, minutes, request.timezone);
        // Heure locale inexistante (passage à l'heure avancée) : on saute.
        if (start === null) continue;

        const startMs = start.getTime();
        const endMs = startMs + request.durationMinutes * 60_000;
        if (startMs < earliestMs) continue;
        if (endMs > request.toMs) break;

        if (
          overlapsAny(
            merged,
            startMs - request.bufferBeforeMinutes * 60_000,
            endMs + request.bufferAfterMinutes * 60_000,
          )
        ) {
          continue;
        }

        slots.push({ startMs, endMs, isoDate, minutesOfDay: minutes });
      }
    }

    if (isoDate === lastIsoDate) break;
    isoDate = nextIsoDate(isoDate);
  }

  return slots;
}

/** Vérifie qu'un créneau précis est toujours réservable. Utilisé par
 *  `book_appointment` : entre la proposition et la confirmation, l'appelant a
 *  parlé pendant vingt secondes et l'agenda a pu bouger. */
export function isSlotStillFree(
  slot: { startMs: number; endMs: number },
  busy: readonly BusyInterval[],
  buffers: { beforeMinutes: number; afterMinutes: number },
): boolean {
  return !overlapsAny(
    mergeBusy(padBusy(busy, buffers.beforeMinutes, buffers.afterMinutes)),
    slot.startMs - buffers.beforeMinutes * 60_000,
    slot.endMs + buffers.afterMinutes * 60_000,
  );
}

/** Étend chaque plage occupée de la marge que l'intervention exige réellement. */
function padBusy(
  busy: readonly BusyInterval[],
  beforeMinutes: number,
  afterMinutes: number,
): BusyInterval[] {
  return busy.map((b) => ({
    startMs: b.startMs - beforeMinutes * 60_000,
    endMs: b.endMs + afterMinutes * 60_000,
  }));
}

export function mergeBusy(intervals: readonly BusyInterval[]): BusyInterval[] {
  const sorted = intervals
    .filter((i) => i.endMs > i.startMs)
    .slice()
    .sort((a, b) => a.startMs - b.startMs);

  const merged: BusyInterval[] = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, interval.endMs);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function overlapsAny(merged: readonly BusyInterval[], startMs: number, endMs: number): boolean {
  // Bornes demi-ouvertes : un rendez-vous qui finit à 10 h n'empêche pas
  // celui qui commence à 10 h.
  return merged.some((b) => startMs < b.endMs && endMs > b.startMs);
}

function ceilToGranularity(minutes: number, granularity: number): number {
  return Math.ceil(minutes / granularity) * granularity;
}

function matchesPartOfDay(minutes: number, part: PartOfDay | undefined): boolean {
  if (!part || part === "ANY") return true;
  const range = PART_OF_DAY_RANGES[part];
  return minutes >= range[0] && minutes < range[1];
}
