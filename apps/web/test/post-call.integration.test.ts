import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { withPlatform } from "@rezar/db";
import {
  completeTranscript,
  computeCosts,
  loadContext,
  notifyCaller,
  notifyOwner,
  persistSummary,
  rollupUsage,
  summarize,
  type PipelineContext,
} from "../src/inngest/functions/post-call-steps";

/** Sans DATABASE_URL, ces tests se sautent : le pipeline écrit partout, le
 *  simuler reviendrait à tester le simulacre. */
const suite = process.env["DATABASE_URL"] ? describe : describe.skip;

interface Seed {
  agencyId: string;
  businessId: string;
  callId: string;
}

async function seed(options: {
  outcome?: string;
  fallbackTriggered?: boolean;
  withTranscript?: boolean;
  withAppointment?: boolean;
  withLead?: boolean;
  billableSeconds?: number;
} = {}): Promise<Seed> {
  const suffix = randomUUID().slice(0, 8);

  return withPlatform("jeu d'essai post-appel", async (db) => {
    const agency = await db.agency.create({
      data: {
        slug: `agence-${suffix}`,
        name: "Agence Nord",
        status: "ACTIVE",
        brands: {
          create: {
            displayName: "Agence Nord",
            emailFromName: "Agence Nord",
            emailFromAddress: `appels@agence-${suffix}.ca`,
            smsSenderId: "+15145550200",
            reportFooterText: "Agence Nord — réception d'appels",
          },
        },
      },
      select: { id: true },
    });

    const business = await db.business.create({
      data: {
        agencyId: agency.id,
        slug: `plomberie-${suffix}`,
        name: "Plomberie Tremblay",
        status: "ACTIVE",
        timezone: "America/Toronto",
        ownerPhoneE164: "+15145550100",
        ownerEmail: `marc-${suffix}@plomberie.ca`,
        averageJobValueCents: 80_000,
        transcriptRetentionDays: 365,
        recordingRetentionDays: 90,
        staffMembers: {
          create: {
            agencyId: agency.id,
            name: "Marc",
            phoneE164: "+15145550100",
            email: `marc-${suffix}@plomberie.ca`,
            isOwner: true,
            isBookable: true,
          },
        },
      },
      select: { id: true, staffMembers: { select: { id: true } } },
    });

    const call = await db.call.create({
      data: {
        agencyId: agency.id,
        businessId: business.id,
        providerCallSid: `CA${suffix}`,
        fromE164: "+15145558888",
        toE164: "+15145550001",
        status: "COMPLETED",
        outcome: (options.outcome ?? "APPOINTMENT_BOOKED") as never,
        urgency: "STANDARD",
        startedAt: new Date("2026-08-19T14:00:00Z"),
        durationSeconds: 180,
        billableSeconds: options.billableSeconds ?? 180,
        estimatedValueCents: 80_000,
        fallbackTriggered: options.fallbackTriggered ?? false,
        isRecoveredMissedCall: true,
      },
      select: { id: true },
    });

    if (options.withTranscript !== false) {
      await db.transcript.create({
        data: {
          agencyId: agency.id,
          businessId: business.id,
          callId: call.id,
          fullText: "",
          purgeAt: new Date("2027-08-19T00:00:00Z"),
          segments: {
            create: [
              { agencyId: agency.id, businessId: business.id, speaker: "AGENT", startMs: 0, endMs: 1_000, text: "Bonjour, Plomberie Tremblay." },
              { agencyId: agency.id, businessId: business.id, speaker: "CALLER", startMs: 2_000, endMs: 6_000, text: "Mon drain est bouché au sous-sol, il y a de l'eau partout." },
              { agencyId: agency.id, businessId: business.id, speaker: "CALLER", startMs: 6_100, endMs: 9_000, text: "Ma carte est le 4539578763621486 si vous voulez un dépôt." },
            ],
          },
        },
      });
    }

    if (options.withLead !== false) {
      await db.lead.create({
        data: {
          agencyId: agency.id,
          businessId: business.id,
          callId: call.id,
          name: "Julie Roy",
          phoneE164: "+15145558888",
          city: "Longueuil",
          problemDescription: "Drain bouché, eau au sous-sol",
          urgency: "STANDARD",
          estimatedValueCents: 80_000,
        },
      });
    }

    if (options.withAppointment) {
      await db.appointment.create({
        data: {
          agencyId: agency.id,
          businessId: business.id,
          callId: call.id,
          staffMemberId: business.staffMembers[0]?.id,
          status: "CONFIRMED",
          startAt: new Date("2026-08-20T14:00:00Z"),
          endAt: new Date("2026-08-20T15:00:00Z"),
          timezone: "America/Toronto",
          customerName: "Julie Roy",
          customerPhoneE164: "+15145558888",
        },
      });
    }

    return { agencyId: agency.id, businessId: business.id, callId: call.id };
  });
}

const created: string[] = [];

async function context(options: Parameters<typeof seed>[0] = {}): Promise<PipelineContext> {
  const s = await seed(options);
  created.push(s.agencyId);
  const ctx = await loadContext(s.callId);
  if (!ctx) throw new Error("contexte introuvable");
  return ctx;
}

afterEach(async () => {
  await withPlatform("nettoyage", async (db) => {
    for (const agencyId of created.splice(0)) {
      await db.agency.delete({ where: { id: agencyId } }).catch(() => undefined);
    }
  });
});

suite("pipeline post-appel", () => {
  describe("transcription", () => {
    it("recompose le texte et produit une version expurgée", async () => {
      const ctx = await context();
      const result = await completeTranscript(ctx);

      expect(result.fullText).toContain("Agent : Bonjour, Plomberie Tremblay.");
      // Les deux segments consécutifs de l'appelant forment un seul tour.
      expect(result.fullText.split("\n")).toHaveLength(2);
      expect(result.redactedText).toContain("[carte masquée]");
      expect(result.redactedText).not.toContain("4539578763621486");
    });

    it("pose les dates de purge depuis la rétention du commerce", async () => {
      const ctx = await context();
      await completeTranscript(ctx);

      const stored = await withPlatform("vérification", async (db) =>
        db.transcript.findUnique({
          where: { callId: ctx.call.id },
          select: { purgeAt: true, fullText: true },
        }),
      );
      // 19 août 2026 + 365 jours.
      expect(stored?.purgeAt.toISOString().slice(0, 10)).toBe("2027-08-19");
      expect(stored?.fullText).not.toBe("");
    });

    it("ne plante pas sur un appel sans transcription", async () => {
      const ctx = await context({ withTranscript: false });
      await expect(completeTranscript(ctx)).resolves.toMatchObject({ fullText: "" });
    });
  });

  describe("résumé", () => {
    it("reprend les champs collectés par les outils", async () => {
      const ctx = await context();
      const transcript = await completeTranscript(ctx);
      const summary = await summarize(ctx, transcript.redactedText);

      // Sans clé de modèle, le repli déterministe : jamais rien plutôt que rien.
      expect(summary.isFallback).toBe(true);
      expect(summary.lead.name).toBe("Julie Roy");
      expect(summary.summary).toContain("Rendez-vous pris.");
    });

    it("écrit le résumé sur l'appel et complète le lead", async () => {
      const ctx = await context();
      const transcript = await completeTranscript(ctx);
      const summary = await summarize(ctx, transcript.redactedText);
      await persistSummary(ctx, summary);

      const stored = await withPlatform("vérification", async (db) =>
        db.call.findUnique({ where: { id: ctx.call.id }, select: { summary: true, urgency: true } }),
      );
      expect(stored?.summary).toContain("Julie Roy");
      expect(stored?.urgency).toBe("STANDARD");
    });
  });

  describe("notifications", () => {
    async function messagesFor(ctx: PipelineContext) {
      return withPlatform("vérification", async (db) =>
        db.message.findMany({
          where: { callId: ctx.call.id },
          orderBy: { templateKey: "asc" },
          select: { channel: true, templateKey: true, toAddress: true, body: true, subject: true },
        }),
      );
    }

    it("envoie le SMS de confirmation à l'appelant", async () => {
      const ctx = await context({ withAppointment: true });
      const summary = await summarize(ctx, "");
      await notifyCaller(ctx, summary);

      const messages = await messagesFor(ctx);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({
        channel: "SMS",
        templateKey: "booking_confirmation_caller",
        toAddress: "+15145558888",
      });
      // Sans synchronisation d'agenda externe confirmée, on n'affirme pas.
      expect(messages[0]?.body).toMatch(/confirmons ce rendez-vous très bientôt/);
    });

    it("n'envoie rien à l'appelant sans rendez-vous", async () => {
      const ctx = await context();
      await notifyCaller(ctx, await summarize(ctx, ""));
      expect(await messagesFor(ctx)).toHaveLength(0);
    });

    it("envoie le courriel de résumé au propriétaire", async () => {
      const ctx = await context();
      const summary = await summarize(ctx, "");
      await notifyOwner(ctx, summary);

      const messages = await messagesFor(ctx);
      const email = messages.find((m) => m.channel === "EMAIL");
      expect(email?.templateKey).toBe("call_summary_owner");
      expect(email?.subject).toContain("Julie Roy");
      // Marque blanche : le nom de la plateforme n'apparaît nulle part.
      expect(`${email?.subject} ${email?.body}`.toLowerCase()).not.toMatch(/rezar/);
    });

    it("double par SMS uniquement quand ça presse", async () => {
      const ctx = await context();
      const summary = await summarize(ctx, "");

      await notifyOwner(ctx, { ...summary, urgency: "STANDARD" });
      expect((await messagesFor(ctx)).filter((m) => m.channel === "SMS")).toHaveLength(0);

      await notifyOwner(ctx, { ...summary, urgency: "EMERGENCY" });
      const sms = (await messagesFor(ctx)).filter((m) => m.channel === "SMS");
      expect(sms).toHaveLength(1);
      expect(sms[0]?.body.startsWith("URGENT — ")).toBe(true);
    });

    it("envoie une alerte « à rappeler » quand l'appel a mal tourné", async () => {
      const ctx = await context({ outcome: "FAILED_FALLBACK", fallbackTriggered: true });
      await notifyOwner(ctx, await summarize(ctx, ""));

      const messages = await messagesFor(ctx);
      expect(messages).toHaveLength(1);
      expect(messages[0]?.templateKey).toBe("call_failed_owner");
      expect(messages[0]?.body).toMatch(/recommandons de le rappeler/);
    });

    it("ne dérange pas le propriétaire pour du démarchage", async () => {
      const ctx = await context({ outcome: "SPAM_OR_ROBOCALL" });
      await notifyOwner(ctx, await summarize(ctx, ""));
      expect(await messagesFor(ctx)).toHaveLength(0);
    });

    it("n'envoie jamais deux fois le même message, même rejoué", async () => {
      const ctx = await context();
      const summary = await summarize(ctx, "");
      await notifyOwner(ctx, summary);
      await notifyOwner(ctx, summary);
      await notifyOwner(ctx, summary);

      // La clé d'idempotence est (appel, gabarit, destinataire).
      expect(await messagesFor(ctx)).toHaveLength(1);
    });
  });

  describe("coûts et usage", () => {
    it("ventile le coût et attribue une part de revenu", async () => {
      const ctx = await context();
      await computeCosts(ctx);

      const cost = await withPlatform("vérification", async (db) =>
        db.callCost.findUnique({ where: { callId: ctx.call.id } }),
      );
      // 3 minutes facturées × 850 micro-cents.
      expect(cost?.telephonyMicros).toBe(3n * 850n);
      expect(cost?.totalCostMicros).toBeGreaterThan(0n);
    });

    it("agrège la période et compte les appels récupérés", async () => {
      const ctx = await context();
      await rollupUsage(ctx);

      const period = await withPlatform("vérification", async (db) =>
        db.usagePeriod.findFirst({ where: { businessId: ctx.ctx.businessId } }),
      );
      expect(period).toMatchObject({ callsTotal: 1, callsRecovered: 1, voiceSeconds: 180 });
      expect(period?.periodStart.toISOString().slice(0, 10)).toBe("2026-08-01");
    });

    it("recalcule l'agrégat au lieu de l'incrémenter", async () => {
      // Un rejeu d'événement ne doit jamais gonfler les compteurs facturés.
      const ctx = await context();
      await rollupUsage(ctx);
      await rollupUsage(ctx);
      await rollupUsage(ctx);

      const period = await withPlatform("vérification", async (db) =>
        db.usagePeriod.findFirst({ where: { businessId: ctx.ctx.businessId } }),
      );
      expect(period).toMatchObject({ callsTotal: 1, voiceSeconds: 180 });
    });
  });

  describe("marque blanche", () => {
    it("retombe sur un habillage neutre quand l'agence n'a pas de marque", async () => {
      const ctx = await context();
      await withPlatform("suppression de la marque", async (db) => {
        await db.brand.deleteMany({ where: { agencyId: ctx.ctx.agencyId } });
      });

      const reloaded = await loadContext(ctx.call.id);
      expect(reloaded?.brand.source).toBe("NEUTRAL_FALLBACK");
      expect(JSON.stringify(reloaded?.brand).toLowerCase()).not.toMatch(/rezar/);
    });
  });
});
