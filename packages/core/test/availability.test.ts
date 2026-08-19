import { describe, expect, it } from "vitest";
import { generateSlots, isSlotStillFree, mergeBusy, type SlotRequest } from "../src/availability";
import { zonedParts, zonedTimeToUtc, type OpeningWindow } from "../src/hours";

const TZ = "America/Toronto";

// Lundi au vendredi, 8 h – 17 h.
const WEEK: OpeningWindow[] = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
  dayOfWeek,
  opensAtMin: 8 * 60,
  closesAtMin: 17 * 60,
  isEmergencyWindow: false,
}));

const at = (iso: string, minutes: number): number => {
  const d = zonedTimeToUtc(iso, minutes, TZ);
  if (!d) throw new Error(`heure locale inexistante : ${iso} +${minutes}`);
  return d.getTime();
};

const base = (over: Partial<SlotRequest> = {}): SlotRequest => ({
  // Mercredi 19 août 2026, 6 h du matin, heure de Toronto.
  fromMs: at("2026-08-19", 6 * 60),
  toMs: at("2026-08-26", 0),
  timezone: TZ,
  openingHours: WEEK,
  exceptions: [],
  durationMinutes: 60,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 15,
  busy: [],
  limit: 3,
  leadTimeMinutes: 60,
  ...over,
});

const local = (ms: number): string => {
  const p = zonedParts(new Date(ms), TZ);
  return `${p.isoDate} ${String(Math.floor(p.minutesOfDay / 60)).padStart(2, "0")}:${String(p.minutesOfDay % 60).padStart(2, "0")}`;
};

describe("génération de créneaux", () => {
  it("propose les premiers créneaux de la journée d'ouverture", () => {
    const slots = generateSlots(base());
    expect(slots.map((s) => local(s.startMs))).toEqual([
      "2026-08-19 08:00",
      "2026-08-19 08:30",
      "2026-08-19 09:00",
    ]);
  });

  it("respecte le délai minimum avant le premier créneau", () => {
    // Il est 8 h 10 : on ne propose pas 8 h 30, il faut le temps de se déplacer.
    const slots = generateSlots(
      base({ fromMs: at("2026-08-19", 8 * 60 + 10), leadTimeMinutes: 120 }),
    );
    expect(local(slots[0]!.startMs)).toBe("2026-08-19 10:30");
  });

  it("ne propose jamais un créneau qui déborde de la fermeture", () => {
    const slots = generateSlots(
      base({ durationMinutes: 90, fromMs: at("2026-08-19", 14 * 60), limit: 10 }),
    );
    const last = slots[slots.length - 1]!;
    expect(zonedParts(new Date(last.endMs), TZ).minutesOfDay).toBeLessThanOrEqual(17 * 60);
  });

  it("saute au lundi quand la semaine est finie", () => {
    // Vendredi 21 août à 16 h : plus rien vendredi, samedi et dimanche fermés.
    const slots = generateSlots(base({ fromMs: at("2026-08-21", 16 * 60), limit: 1 }));
    expect(local(slots[0]!.startMs)).toBe("2026-08-24 08:00");
  });

  it("évite les plages occupées, tampon compris", () => {
    // Rendez-vous existant de 9 h à 10 h. Avec 15 min de tampon après, le
    // créneau de 8 h 30 (fin 9 h 30) et celui de 10 h ne passent pas.
    const slots = generateSlots(
      base({
        busy: [{ startMs: at("2026-08-19", 9 * 60), endMs: at("2026-08-19", 10 * 60) }],
        bufferBeforeMinutes: 15,
        limit: 3,
      }),
    );
    expect(slots.map((s) => local(s.startMs))).toEqual([
      "2026-08-19 10:30",
      "2026-08-19 11:00",
      "2026-08-19 11:30",
    ]);
  });

  it("applique le tampon au rendez-vous existant, pas seulement au candidat", () => {
    // Rendez-vous de 11 h à 12 h, 15 min de battement. Le technicien n'est
    // pas libre à 12 h : il est sur la route. Ne padder que le candidat
    // produirait des retards en cascade sur toute la journée.
    const slots = generateSlots(
      base({
        fromMs: at("2026-08-19", 8 * 60),
        busy: [{ startMs: at("2026-08-19", 11 * 60), endMs: at("2026-08-19", 12 * 60) }],
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 15,
        limit: 10,
      }),
    );
    const afterLunch = slots.filter((s) => s.minutesOfDay >= 12 * 60);
    expect(local(afterLunch[0]!.startMs)).toBe("2026-08-19 12:30");
  });

  it("traite les bornes comme demi-ouvertes", () => {
    // Un rendez-vous qui finit à 9 h n'empêche pas celui qui commence à 9 h.
    const slots = generateSlots(
      base({
        busy: [{ startMs: at("2026-08-19", 8 * 60), endMs: at("2026-08-19", 9 * 60) }],
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        limit: 1,
      }),
    );
    expect(local(slots[0]!.startMs)).toBe("2026-08-19 09:00");
  });

  it("respecte le moment de la journée demandé", () => {
    const slots = generateSlots(base({ partOfDay: "AFTERNOON", limit: 2 }));
    expect(slots.map((s) => local(s.startMs))).toEqual([
      "2026-08-19 12:00",
      "2026-08-19 12:30",
    ]);
  });

  it("applique les horaires réduits d'un jour d'exception", () => {
    const slots = generateSlots(
      base({
        exceptions: [
          { date: "2026-08-19", isClosed: false, opensAtMin: 9 * 60, closesAtMin: 11 * 60 },
        ],
        limit: 10,
      }),
    );
    const wednesday = slots.filter((s) => s.isoDate === "2026-08-19");
    expect(wednesday.map((s) => local(s.startMs))).toEqual([
      "2026-08-19 09:00",
      "2026-08-19 09:30",
      "2026-08-19 10:00",
    ]);
  });

  it("saute entièrement un jour férié", () => {
    const slots = generateSlots(
      base({ exceptions: [{ date: "2026-08-19", isClosed: true }], limit: 1 }),
    );
    expect(slots[0]!.isoDate).toBe("2026-08-20");
  });

  it("ne renvoie rien quand tout est occupé", () => {
    const slots = generateSlots(
      base({
        toMs: at("2026-08-20", 0),
        busy: [{ startMs: at("2026-08-19", 0), endMs: at("2026-08-20", 0) }],
      }),
    );
    expect(slots).toEqual([]);
  });

  it("respecte la limite demandée", () => {
    expect(generateSlots(base({ limit: 1 }))).toHaveLength(1);
    expect(generateSlots(base({ limit: 5 }))).toHaveLength(5);
  });

  it("ne boucle pas indéfiniment quand le commerce n'ouvre jamais", () => {
    const slots = generateSlots(base({ openingHours: [], toMs: at("2026-12-31", 0) }));
    expect(slots).toEqual([]);
  });
});

describe("heure avancée", () => {
  it("ne propose jamais une heure locale qui n'existe pas", () => {
    // 8 mars 2026 : l'horloge saute de 2 h à 3 h à Toronto.
    expect(zonedTimeToUtc("2026-03-08", 2 * 60 + 30, TZ)).toBeNull();

    const nightShift: OpeningWindow[] = [0].map((dayOfWeek) => ({
      dayOfWeek,
      opensAtMin: 0,
      closesAtMin: 6 * 60,
      isEmergencyWindow: false,
    }));
    const slots = generateSlots(
      base({
        fromMs: Date.UTC(2026, 2, 8, 4, 0), // 23 h le 7 mars, heure de Toronto
        toMs: Date.UTC(2026, 2, 9, 12, 0),
        openingHours: nightShift,
        durationMinutes: 30,
        bufferAfterMinutes: 0,
        leadTimeMinutes: 0,
        limit: 20,
      }),
    );
    // Aucun créneau ne tombe dans l'heure qui n'existe pas.
    expect(slots.map((s) => s.minutesOfDay)).not.toContain(2 * 60);
    expect(slots.map((s) => s.minutesOfDay)).not.toContain(2 * 60 + 30);
    // Et tous les créneaux produits sont bien reconvertibles.
    for (const slot of slots) {
      expect(zonedParts(new Date(slot.startMs), TZ).minutesOfDay).toBe(slot.minutesOfDay);
    }
  });

  it("compte correctement la journée de 25 heures", () => {
    // 1er novembre 2026 : retour à l'heure normale, 2 h sonne deux fois.
    const morning = zonedTimeToUtc("2026-11-01", 9 * 60, TZ);
    expect(zonedParts(morning!, TZ).minutesOfDay).toBe(9 * 60);
  });
});

describe("fusion des plages occupées", () => {
  it("fusionne les chevauchements et les contiguïtés", () => {
    expect(
      mergeBusy([
        { startMs: 300, endMs: 400 },
        { startMs: 0, endMs: 100 },
        { startMs: 50, endMs: 150 },
        { startMs: 400, endMs: 500 },
      ]),
    ).toEqual([
      { startMs: 0, endMs: 150 },
      { startMs: 300, endMs: 500 },
    ]);
  });

  it("écarte les intervalles vides ou inversés", () => {
    expect(mergeBusy([{ startMs: 100, endMs: 100 }, { startMs: 200, endMs: 150 }])).toEqual([]);
  });
});

describe("revérification avant réservation", () => {
  const slot = { startMs: at("2026-08-19", 10 * 60), endMs: at("2026-08-19", 11 * 60) };

  it("accepte un créneau resté libre", () => {
    expect(isSlotStillFree(slot, [], { beforeMinutes: 0, afterMinutes: 15 })).toBe(true);
  });

  it("refuse un créneau pris entre-temps", () => {
    // L'appelant a parlé vingt secondes, un autre rendez-vous s'est glissé.
    expect(
      isSlotStillFree(
        slot,
        [{ startMs: at("2026-08-19", 10 * 60 + 30), endMs: at("2026-08-19", 11 * 60) }],
        { beforeMinutes: 0, afterMinutes: 0 },
      ),
    ).toBe(false);
  });

  it("refuse quand seul le tampon est touché", () => {
    expect(
      isSlotStillFree(
        slot,
        [{ startMs: at("2026-08-19", 11 * 60), endMs: at("2026-08-19", 12 * 60) }],
        { beforeMinutes: 0, afterMinutes: 15 },
      ),
    ).toBe(false);
  });
});
