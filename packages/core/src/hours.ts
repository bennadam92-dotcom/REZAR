/** Heures d'ouverture, dans le fuseau du commerce.
 *
 *  Pas de dépendance à une bibliothèque de dates : `Intl.DateTimeFormat` avec
 *  `timeZone` donne exactement ce qu'il faut, et gère l'heure avancée. Les
 *  formateurs sont mis en cache parce que cette fonction est appelée sur le
 *  chemin critique de chaque appel entrant. */

export interface OpeningWindow {
  /** 0 = dimanche … 6 = samedi */
  dayOfWeek: number;
  opensAtMin: number;
  closesAtMin: number;
  /** Fenêtre de joignabilité pour les urgences, pas d'ouverture au public. */
  isEmergencyWindow: boolean;
}

export interface HoursException {
  /** ISO `YYYY-MM-DD`, dans le fuseau du commerce. */
  date: string;
  isClosed: boolean;
  opensAtMin?: number | null;
  closesAtMin?: number | null;
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  /** 0 = dimanche … 6 = samedi */
  dayOfWeek: number;
  minutesOfDay: number;
  isoDate: string;
}

const WEEKDAYS: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      // h23 explicitement : `hour12: false` renvoie "24" à minuit sur
      // certaines versions d'ICU, ce qui décalerait tout d'un jour.
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";

  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const dayOfWeek = WEEKDAYS[get("weekday")] ?? 0;

  return {
    year,
    month,
    day,
    dayOfWeek,
    minutesOfDay: hour * 60 + minute,
    isoDate: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

export type OpenState = "OPEN" | "EMERGENCY_ONLY" | "CLOSED";

export function resolveOpenState(
  instant: Date,
  timeZone: string,
  windows: readonly OpeningWindow[],
  exceptions: readonly HoursException[] = [],
): OpenState {
  const now = zonedParts(instant, timeZone);
  const exception = exceptions.find((e) => e.date === now.isoDate);

  if (exception) {
    if (exception.isClosed) return "CLOSED";
    const opens = exception.opensAtMin ?? 0;
    const closes = exception.closesAtMin ?? 24 * 60;
    return now.minutesOfDay >= opens && now.minutesOfDay < closes ? "OPEN" : "CLOSED";
  }

  const today = windows.filter((w) => w.dayOfWeek === now.dayOfWeek);
  const inWindow = (w: OpeningWindow): boolean =>
    now.minutesOfDay >= w.opensAtMin && now.minutesOfDay < w.closesAtMin;

  if (today.some((w) => !w.isEmergencyWindow && inWindow(w))) return "OPEN";
  if (today.some((w) => w.isEmergencyWindow && inWindow(w))) return "EMERGENCY_ONLY";
  return "CLOSED";
}

/** Un appel hors des heures d'ouverture au public. C'est l'un des deux
 *  numérateurs du revenu récupéré (docs/01 §3). */
export function isAfterHours(
  instant: Date,
  timeZone: string,
  windows: readonly OpeningWindow[],
  exceptions: readonly HoursException[] = [],
): boolean {
  return resolveOpenState(instant, timeZone, windows, exceptions) !== "OPEN";
}

/** Décalage du fuseau à un instant donné, en millisecondes. */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  const asIfUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    Math.floor(p.minutesOfDay / 60),
    p.minutesOfDay % 60,
  );
  // On perd les secondes et millisecondes : sans importance, aucun fuseau
  // n'a de décalage à la seconde près depuis 1972.
  return asIfUtc - Math.floor(instant.getTime() / 60_000) * 60_000;
}

/**
 * Heure locale (date ISO + minutes depuis minuit) vers instant absolu.
 *
 * Deux passes : la première estime le décalage, la seconde le corrige quand
 * l'estimation tombait du mauvais côté d'un changement d'heure.
 *
 * Renvoie `null` pour une heure locale qui n'existe pas — le 8 mars 2026 à
 * 2 h 30 à Toronto, l'horloge saute de 2 h à 3 h. Un créneau proposé à une
 * heure inexistante serait un rendez-vous manqué.
 */
export function zonedTimeToUtc(
  isoDate: string,
  minutesOfDay: number,
  timeZone: string,
): Date | null {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return null;

  const naive = Date.UTC(y, m - 1, d, Math.floor(minutesOfDay / 60), minutesOfDay % 60);
  let instant = new Date(naive - zoneOffsetMs(new Date(naive), timeZone));
  instant = new Date(naive - zoneOffsetMs(instant, timeZone));

  const check = zonedParts(instant, timeZone);
  if (check.isoDate !== isoDate || check.minutesOfDay !== minutesOfDay) return null;
  return instant;
}

/** Avance d'un jour calendaire local, sans arithmétique sur les millisecondes
 *  (un jour ne fait pas toujours 24 h). */
export function nextIsoDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + 1));
  return next.toISOString().slice(0, 10);
}

/** Fenêtres d'ouverture au public applicables à une date locale donnée. */
export function windowsForDate(
  isoDate: string,
  dayOfWeek: number,
  windows: readonly OpeningWindow[],
  exceptions: readonly HoursException[],
): Array<{ opensAtMin: number; closesAtMin: number }> {
  const exception = exceptions.find((e) => e.date === isoDate);
  if (exception) {
    if (exception.isClosed) return [];
    return [
      {
        opensAtMin: exception.opensAtMin ?? 0,
        closesAtMin: exception.closesAtMin ?? 24 * 60,
      },
    ];
  }
  return windows
    .filter((w) => w.dayOfWeek === dayOfWeek && !w.isEmergencyWindow)
    .map((w) => ({ opensAtMin: w.opensAtMin, closesAtMin: w.closesAtMin }))
    .sort((a, b) => a.opensAtMin - b.opensAtMin);
}
