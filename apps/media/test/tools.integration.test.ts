import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { withPlatform } from "@rezar/db";
import { loadCallBundle } from "../src/load-bundle";
import type { CallBundle } from "../src/load-bundle";
import { executeTool } from "../src/tools";
import { dropFixture, seedFixture, type Fixture } from "./fixtures";

/** Ces tests exigent une vraie base : la protection anti-double-booking est
 *  une contrainte d'exclusion PostgreSQL, pas du code applicatif. La simuler
 *  reviendrait à tester le simulacre. */
const suite = process.env["DATABASE_URL"] ? describe : describe.skip;

// Mercredi 19 août 2026, 10 h heure de Toronto — le commerce est ouvert.
const NOW = new Date("2026-08-19T14:00:00Z");

suite("outils de l'agent", () => {
  let fixture: Fixture;
  let bundle: CallBundle;

  beforeAll(async () => {
    // Seul `Date` est simulé : les délais des outils doivent rester réels.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    fixture = await seedFixture();
    bundle = await loadCallBundle({
      callId: fixture.callId,
      agencyId: fixture.agencyId,
      businessId: fixture.businessId,
      providerCallSid: fixture.providerCallSid,
    });
  });

  afterAll(async () => {
    vi.useRealTimers();
    await dropFixture(fixture);
  });

  afterEach(async () => {
    await withPlatform("nettoyage entre tests", async (db) => {
      await db.appointment.deleteMany({ where: { businessId: fixture.businessId } });
      await db.idempotencyKey.deleteMany({ where: { agencyId: fixture.agencyId } });
    });
    bundle.state.offeredSlots = [];
    bundle.state.appointmentId = null;
  });

  const call = (name: string, args: unknown, timeout = 5_000) =>
    executeTool(bundle, { id: `t${Math.random()}`, name: name as never, rawArguments: JSON.stringify(args) }, timeout);

  describe("check_service_area", () => {
    it("reconnaît un code postal desservi", async () => {
      const result = await call("check_service_area", { postalCode: "J4B 5H2" });
      expect(result).toMatchObject({ ok: true, data: { served: true } });
    });

    it("ne tranche pas sans adresse", async () => {
      const result = await call("check_service_area", {});
      expect(result).toMatchObject({ ok: true, data: { served: null } });
    });

    it("dit non sans faire raccrocher", async () => {
      const result = await call("check_service_area", { city: "Québec" });
      expect(result).toMatchObject({ ok: true, data: { served: false } });
      expect(JSON.stringify(result)).toMatch(/ne raccroche pas/);
    });
  });

  describe("lookup_service", () => {
    it("trouve le service et donne la fourchette, jamais un montant seul", async () => {
      const result = await call("lookup_service", { query: "mon drain est bouché" });
      const data = (result as { data: { services: Array<{ price: { say: string } }> } }).data;
      // Intl insère une espace insécable avant le symbole : on compare sur le
      // fond, pas sur l'octet.
      expect(data.services[0]?.price.say.replace(/\u00a0/g, " ")).toBe(
        "entre 150,00 $ et 300,00 $",
      );
    });

    it("mémorise les montants autorisés pour la détection a posteriori", async () => {
      await call("lookup_service", { query: "drain bouché" });
      expect(bundle.state.authorizedAmountsCents).toEqual([15_000, 30_000]);
    });

    it("ne devine pas un service absent du catalogue", async () => {
      const result = await call("lookup_service", { query: "réparer ma toiture" });
      expect((result as { data: { services: unknown[] } }).data.services).toEqual([]);
    });
  });

  describe("lookup_availability", () => {
    it("propose les prochains créneaux ouvrés", async () => {
      const result = await call("lookup_availability", { limit: 3, preferredPartOfDay: "ANY" });
      const slots = (result as { data: { slots: Array<{ startsAt: string }> } }).data.slots;
      expect(slots).toHaveLength(3);
      // 10 h + 60 min de délai minimum → premier créneau à 11 h.
      expect(slots[0]?.startsAt).toBe("2026-08-19T15:00:00.000Z");
    });

    it("contourne un rendez-vous existant, tampon compris", async () => {
      await withPlatform("rendez-vous existant", async (db) => {
        await db.appointment.create({
          data: {
            agencyId: fixture.agencyId,
            businessId: fixture.businessId,
            staffMemberId: fixture.staffId,
            status: "CONFIRMED",
            startAt: new Date("2026-08-19T15:00:00Z"),
            endAt: new Date("2026-08-19T16:00:00Z"),
            timezone: "America/Toronto",
          },
        });
      });

      const result = await call("lookup_availability", { limit: 1, preferredPartOfDay: "ANY" });
      const slots = (result as { data: { slots: Array<{ startsAt: string }> } }).data.slots;
      // 15 h UTC est pris jusqu'à 16 h, plus 15 min de tampon → 16 h 30.
      expect(slots[0]?.startsAt).toBe("2026-08-19T16:30:00.000Z");
    });
  });

  describe("book_appointment", () => {
    const booking = (startsAt: string) => ({
      slotStart: startsAt,
      serviceId: fixture.serviceId,
      customerName: "Julie Roy",
      customerPhoneE164: "+15145558888",
      addressLine1: "12 rue Principale",
      city: "Longueuil",
      postalCode: "J4B 5H2",
    });

    async function offerSlots(): Promise<string> {
      const result = await call("lookup_availability", { limit: 3, preferredPartOfDay: "ANY" });
      return (result as { data: { slots: Array<{ startsAt: string }> } }).data.slots[0]!.startsAt;
    }

    it("réserve un créneau proposé", async () => {
      const slot = await offerSlots();
      const result = await call("book_appointment", booking(slot));
      expect(result).toMatchObject({ ok: true, data: { booked: true } });

      const stored = await withPlatform("vérification", async (db) =>
        db.appointment.findFirst({ where: { businessId: fixture.businessId } }),
      );
      expect(stored?.startAt.toISOString()).toBe(slot);
      expect(stored?.customerName).toBe("Julie Roy");
    });

    it("refuse un créneau que l'agent a inventé", async () => {
      // Aucun appel à lookup_availability : le modèle sort une heure de nulle part.
      const result = await call("book_appointment", booking("2026-08-19T19:00:00.000Z"));
      expect(result).toMatchObject({ ok: true, data: { reason: "SLOT_NOT_OFFERED" } });

      const count = await withPlatform("vérification", async (db) =>
        db.appointment.count({ where: { businessId: fixture.businessId } }),
      );
      expect(count).toBe(0);
    });

    it("est idempotent : un rejeu ne crée pas un second rendez-vous", async () => {
      const slot = await offerSlots();
      const first = await call("book_appointment", booking(slot));
      const second = await call("book_appointment", booking(slot));

      const idOf = (r: unknown): string =>
        (r as { data: { appointmentId: string } }).data.appointmentId;
      expect(idOf(second)).toBe(idOf(first));

      const count = await withPlatform("vérification", async (db) =>
        db.appointment.count({ where: { businessId: fixture.businessId } }),
      );
      expect(count).toBe(1);
    });

    it("détecte un créneau pris entre-temps par un autre appel", async () => {
      const slot = await offerSlots();
      // Un autre appelant réserve pendant que le nôtre parle encore.
      await withPlatform("appel concurrent", async (db) => {
        await db.appointment.create({
          data: {
            agencyId: fixture.agencyId,
            businessId: fixture.businessId,
            staffMemberId: fixture.staffId,
            status: "CONFIRMED",
            startAt: new Date(slot),
            endAt: new Date(Date.parse(slot) + 60 * 60_000),
            timezone: "America/Toronto",
          },
        });
      });

      const result = await call("book_appointment", booking(slot));
      // C'est PostgreSQL qui a tranché, via la contrainte d'exclusion GiST.
      expect(result).toMatchObject({ ok: true, data: { reason: "SLOT_TAKEN" } });
      expect(bundle.state.offeredSlots.some((s) => s.startMs === Date.parse(slot))).toBe(false);
    });

    it("marque l'appel comme rendez-vous pris", async () => {
      const slot = await offerSlots();
      await call("book_appointment", booking(slot));
      const stored = await withPlatform("vérification", async (db) =>
        db.call.findUnique({ where: { id: fixture.callId }, select: { outcome: true } }),
      );
      expect(stored?.outcome).toBe("APPOINTMENT_BOOKED");
    });
  });

  describe("take_message", () => {
    it("crée un lead actionnable et signale les champs manquants", async () => {
      const result = await call("take_message", {
        customerName: "Paul Gagnon",
        customerPhoneE164: "+15145557777",
        problemDescription: "Robinet qui goutte depuis deux jours",
        urgency: "STANDARD",
        city: "Brossard",
      });
      expect(result).toMatchObject({ ok: true, data: { recorded: true } });
      expect((result as { data: { missingFields: string[] } }).data.missingFields).toContain(
        "addressLine1",
      );

      const lead = await withPlatform("vérification", async (db) =>
        db.lead.findUnique({ where: { callId: fixture.callId } }),
      );
      expect(lead?.isInServiceArea).toBe(true);
      expect(lead?.estimatedValueCents).toBe(80_000);
    });

    it("valorise une urgence au tarif d'urgence", async () => {
      await call("take_message", {
        customerName: "Paul Gagnon",
        customerPhoneE164: "+15145557777",
        problemDescription: "Dégât d'eau au sous-sol",
        urgency: "EMERGENCY",
        city: "Brossard",
      });
      const lead = await withPlatform("vérification", async (db) =>
        db.lead.findUnique({ where: { callId: fixture.callId } }),
      );
      expect(lead?.estimatedValueCents).toBe(200_000);
    });
  });

  describe("transfer_to_human", () => {
    it("inscrit la cible sur l'appel sans composer lui-même", async () => {
      const result = await call("transfer_to_human", {
        reason: "dégât d'eau en cours",
        urgency: "EMERGENCY",
      });
      expect(result).toMatchObject({ ok: true, data: { transferring: true } });

      const stored = await withPlatform("vérification", async (db) =>
        db.call.findUnique({
          where: { id: fixture.callId },
          select: { transferAttempted: true, transferToE164: true, transferConnected: true },
        }),
      );
      // La route de repli composera ce numéro : le serveur média ne le fait jamais.
      expect(stored).toMatchObject({
        transferAttempted: true,
        transferToE164: "+15145550100",
        transferConnected: false,
      });
    });
  });

  describe("validation et délais", () => {
    it("rejette des arguments invalides sans atteindre la base", async () => {
      const result = await call("book_appointment", {
        slotStart: "pas une date",
        customerName: "",
        customerPhoneE164: "0000",
      });
      expect(result).toMatchObject({ ok: false, recoverable: true });
      expect((result as { error: string }).error).toMatch(/arguments invalides/);
    });

    it("abandonne un outil trop lent plutôt que de laisser un blanc", async () => {
      const result = await call("lookup_availability", { limit: 3, preferredPartOfDay: "ANY" }, 1);
      expect(result).toMatchObject({ ok: false, recoverable: true });
      expect((result as { error: string }).error).toMatch(/délai dépassé/);
    });

    it("refuse un outil inconnu sans possibilité de reprise", async () => {
      const result = await call("supprimer_la_base", {});
      expect(result).toMatchObject({ ok: false, recoverable: false });
    });
  });
});
