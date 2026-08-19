import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { withPlatform } from "@rezar/db";
import { sendOne } from "../src/inngest/functions/dispatch-messages";
import { purgeDueRecordings, purgeDueTranscripts } from "../src/inngest/functions/purge-expired";
import type { MessageTransport } from "../src/lib/notify";

const suite = process.env["DATABASE_URL"] ? describe : describe.skip;

const created: string[] = [];

afterEach(async () => {
  await withPlatform("nettoyage", async (db) => {
    for (const agencyId of created.splice(0)) {
      await db.agency.delete({ where: { id: agencyId } }).catch(() => undefined);
    }
  });
});

async function seedTenant(): Promise<{ agencyId: string; businessId: string; callId: string }> {
  const suffix = randomUUID().slice(0, 8);
  return withPlatform("jeu d'essai livraison", async (db) => {
    const agency = await db.agency.create({
      data: { slug: `agence-${suffix}`, name: "Agence", status: "ACTIVE" },
      select: { id: true },
    });
    created.push(agency.id);
    const business = await db.business.create({
      data: { agencyId: agency.id, slug: `commerce-${suffix}`, name: "Commerce", status: "ACTIVE" },
      select: { id: true },
    });
    const call = await db.call.create({
      data: {
        agencyId: agency.id,
        businessId: business.id,
        providerCallSid: `CA${suffix}`,
        fromE164: "+15145558888",
        toE164: "+15145550001",
      },
      select: { id: true },
    });
    return { agencyId: agency.id, businessId: business.id, callId: call.id };
  });
}

function fakeTransport(behaviour: "ok" | "transient" | "permanent"): MessageTransport {
  return {
    id: "fake",
    channel: "SMS",
    async send() {
      if (behaviour === "ok") return { providerMessageId: "SM123" };
      const error = new Error(behaviour === "permanent" ? "numéro invalide" : "réseau");
      throw Object.assign(error, { permanentFailure: behaviour === "permanent" });
    },
  };
}

suite("livraison des messages", () => {
  async function queue(seed: Awaited<ReturnType<typeof seedTenant>>) {
    return withPlatform("mise en file", async (db) =>
      db.message.create({
        data: {
          agencyId: seed.agencyId,
          businessId: seed.businessId,
          callId: seed.callId,
          channel: "SMS",
          toAddress: "+15145558888",
          fromAddress: "+15145550200",
          body: "Rendez-vous confirmé.",
          status: "QUEUED",
          idempotencyKey: randomUUID(),
        },
        select: {
          id: true,
          channel: true,
          toAddress: true,
          fromAddress: true,
          subject: true,
          body: true,
        },
      }),
    );
  }

  it("marque le message envoyé et conserve l'identifiant fournisseur", async () => {
    const seed = await seedTenant();
    const message = await queue(seed);

    expect(await sendOne(seed, message, fakeTransport("ok"))).toBe(true);

    const stored = await withPlatform("vérification", async (db) =>
      db.message.findUnique({ where: { id: message.id } }),
    );
    expect(stored).toMatchObject({ status: "SENT", providerMessageId: "SM123", provider: "fake" });
    expect(stored?.sentAt).not.toBeNull();
  });

  it("laisse un échec temporaire reprenable par le balayage", async () => {
    const seed = await seedTenant();
    const message = await queue(seed);

    expect(await sendOne(seed, message, fakeTransport("transient"))).toBe(false);

    const stored = await withPlatform("vérification", async (db) =>
      db.message.findUnique({ where: { id: message.id } }),
    );
    // FAILED est repris ; le message n'est pas perdu.
    expect(stored?.status).toBe("FAILED");
    expect(stored?.errorMessage).toContain("réseau");
  });

  it("rend terminal un échec définitif plutôt que de brûler du quota", async () => {
    const seed = await seedTenant();
    const message = await queue(seed);

    await sendOne(seed, message, fakeTransport("permanent"));

    const stored = await withPlatform("vérification", async (db) =>
      db.message.findUnique({ where: { id: message.id } }),
    );
    // UNDELIVERED n'est jamais repris : réessayer un numéro invalide ne
    // changerait rien.
    expect(stored?.status).toBe("UNDELIVERED");
  });
});

suite("purge de rétention", () => {
  it("purge un enregistrement échu et laisse les autres", async () => {
    const seed = await seedTenant();
    const now = new Date("2026-08-19T00:00:00Z");

    const ids = await withPlatform("enregistrements", async (db) => {
      const expired = await db.recording.create({
        data: {
          agencyId: seed.agencyId,
          businessId: seed.businessId,
          callId: seed.callId,
          storageBucket: "rec",
          storageKey: "a/expire.mp3",
          encryptionKeyId: "k1",
          dataKeyCiphertext: Buffer.from("x"),
          encryptionIv: Buffer.from("y"),
          purgeAt: new Date("2026-08-18T00:00:00Z"),
        },
        select: { id: true },
      });
      return { expired: expired.id };
    });

    expect(await purgeDueRecordings(now)).toBe(1);

    const stored = await withPlatform("vérification", async (db) =>
      db.recording.findUnique({ where: { id: ids.expired } }),
    );
    // La ligne survit pour l'audit, mais la clé de stockage est effacée.
    expect(stored?.purgedAt).not.toBeNull();
    expect(stored?.storageKey).toBe("");
  });

  it("ne purge pas un enregistrement encore dans sa période", async () => {
    const seed = await seedTenant();
    await withPlatform("enregistrement récent", async (db) => {
      await db.recording.create({
        data: {
          agencyId: seed.agencyId,
          businessId: seed.businessId,
          callId: seed.callId,
          storageBucket: "rec",
          storageKey: "a/recent.mp3",
          encryptionKeyId: "k1",
          dataKeyCiphertext: Buffer.from("x"),
          encryptionIv: Buffer.from("y"),
          purgeAt: new Date("2027-01-01T00:00:00Z"),
        },
      });
    });
    expect(await purgeDueRecordings(new Date("2026-08-19T00:00:00Z"))).toBe(0);
  });

  it("vide le texte et supprime les segments d'une transcription échue", async () => {
    const seed = await seedTenant();
    const transcriptId = await withPlatform("transcription", async (db) => {
      const t = await db.transcript.create({
        data: {
          agencyId: seed.agencyId,
          businessId: seed.businessId,
          callId: seed.callId,
          fullText: "Appelant : mon drain est bouché",
          redactedText: "Appelant : mon drain est bouché",
          purgeAt: new Date("2026-08-18T00:00:00Z"),
          segments: {
            create: [
              {
                agencyId: seed.agencyId,
                businessId: seed.businessId,
                speaker: "CALLER",
                startMs: 0,
                endMs: 100,
                text: "mon drain est bouché",
              },
            ],
          },
        },
        select: { id: true },
      });
      return t.id;
    });

    expect(await purgeDueTranscripts(new Date("2026-08-19T00:00:00Z"))).toBe(1);

    const after = await withPlatform("vérification", async (db) =>
      db.transcript.findUnique({
        where: { id: transcriptId },
        select: { fullText: true, redactedText: true, purgedAt: true, _count: { select: { segments: true } } },
      }),
    );
    expect(after).toMatchObject({ fullText: "", redactedText: null });
    expect(after?.purgedAt).not.toBeNull();
    expect(after?._count.segments).toBe(0);
  });

  it("est idempotente : une seconde passe ne repurge rien", async () => {
    const seed = await seedTenant();
    await withPlatform("transcription", async (db) => {
      await db.transcript.create({
        data: {
          agencyId: seed.agencyId,
          businessId: seed.businessId,
          callId: seed.callId,
          fullText: "x",
          purgeAt: new Date("2026-08-18T00:00:00Z"),
        },
      });
    });
    const now = new Date("2026-08-19T00:00:00Z");
    expect(await purgeDueTranscripts(now)).toBe(1);
    expect(await purgeDueTranscripts(now)).toBe(0);
  });
});
