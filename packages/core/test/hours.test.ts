import { describe, expect, it } from "vitest";
import { isAfterHours, resolveOpenState, zonedParts, type OpeningWindow } from "../src/hours.js";

const TZ = "America/Toronto";

// Lundi au vendredi, 8 h – 17 h. Nuits et week-ends en urgence seulement.
const WEEK: OpeningWindow[] = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
  dayOfWeek,
  opensAtMin: 8 * 60,
  closesAtMin: 17 * 60,
  isEmergencyWindow: false,
}));
const EMERGENCY: OpeningWindow[] = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
  dayOfWeek,
  opensAtMin: 0,
  closesAtMin: 24 * 60,
  isEmergencyWindow: true,
}));

describe("conversion de fuseau", () => {
  it("donne le bon jour de semaine et la bonne minute", () => {
    // 2026-08-19 14:30 UTC = 10:30 à Toronto, un mercredi.
    const parts = zonedParts(new Date("2026-08-19T14:30:00Z"), TZ);
    expect(parts).toMatchObject({ dayOfWeek: 3, minutesOfDay: 630, isoDate: "2026-08-19" });
  });

  it("ne décale pas d'un jour à minuit local", () => {
    // Le piège h12/h24 : minuit doit valoir 0 minute, pas 1440.
    const parts = zonedParts(new Date("2026-08-19T04:00:00Z"), TZ);
    expect(parts).toMatchObject({ minutesOfDay: 0, isoDate: "2026-08-19" });
  });

  it("suit l'heure avancée", () => {
    // Même heure UTC, de part et d'autre du changement d'heure.
    const summer = zonedParts(new Date("2026-07-01T12:00:00Z"), TZ);
    const winter = zonedParts(new Date("2026-01-01T12:00:00Z"), TZ);
    expect(summer.minutesOfDay).toBe(8 * 60);
    expect(winter.minutesOfDay).toBe(7 * 60);
  });
});

describe("état d'ouverture", () => {
  it("est ouvert un mercredi à 10 h 30", () => {
    expect(resolveOpenState(new Date("2026-08-19T14:30:00Z"), TZ, WEEK)).toBe("OPEN");
  });

  it("est fermé un mercredi à 22 h", () => {
    expect(resolveOpenState(new Date("2026-08-20T02:00:00Z"), TZ, WEEK)).toBe("CLOSED");
  });

  it("est fermé le dimanche", () => {
    expect(resolveOpenState(new Date("2026-08-23T14:30:00Z"), TZ, WEEK)).toBe("CLOSED");
  });

  it("distingue la joignabilité d'urgence de l'ouverture au public", () => {
    const at22h = new Date("2026-08-20T02:00:00Z");
    expect(resolveOpenState(at22h, TZ, [...WEEK, ...EMERGENCY])).toBe("EMERGENCY_ONLY");
    // Une fenêtre d'urgence ne rend pas l'appel « pendant les heures » :
    // il compte quand même comme récupéré.
    expect(isAfterHours(at22h, TZ, [...WEEK, ...EMERGENCY])).toBe(true);
  });

  it("ferme le commerce un jour férié", () => {
    const wednesday = new Date("2026-08-19T14:30:00Z");
    expect(
      resolveOpenState(wednesday, TZ, WEEK, [{ date: "2026-08-19", isClosed: true }]),
    ).toBe("CLOSED");
  });

  it("applique des horaires réduits une veille de fête", () => {
    const exception = [{ date: "2026-08-19", isClosed: false, opensAtMin: 9 * 60, closesAtMin: 12 * 60 }];
    expect(resolveOpenState(new Date("2026-08-19T14:30:00Z"), TZ, WEEK, exception)).toBe("OPEN");
    expect(resolveOpenState(new Date("2026-08-19T17:00:00Z"), TZ, WEEK, exception)).toBe("CLOSED");
  });

  it("traite la borne de fermeture comme exclusive", () => {
    expect(resolveOpenState(new Date("2026-08-19T21:00:00Z"), TZ, WEEK)).toBe("CLOSED");
    expect(resolveOpenState(new Date("2026-08-19T20:59:00Z"), TZ, WEEK)).toBe("OPEN");
  });
});
