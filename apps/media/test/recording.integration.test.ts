import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { DualChannelRecorder, readWavHeader } from "@rezar/audio";
import { withPlatform } from "@rezar/db";
import { createMemoryStore, open, recordingKey } from "@rezar/storage";
import { storeRecording } from "../src/recording/uploader";

const suite = process.env["DATABASE_URL"] ? describe : describe.skip;

const masterKey = randomBytes(32);
const masterKeyBase64 = masterKey.toString("base64");
const created: string[] = [];

afterEach(async () => {
  await withPlatform("nettoyage", async (db) => {
    for (const agencyId of created.splice(0)) {
      await db.agency.delete({ where: { id: agencyId } }).catch(() => undefined);
    }
  });
});

async function seed(): Promise<{ agencyId: string; businessId: string; callId: string }> {
  const suffix = randomUUID().slice(0, 8);
  return withPlatform("jeu d'essai enregistrement", async (db) => {
    const agency = await db.agency.create({
      data: { slug: `ag-${suffix}`, name: "Agence", status: "ACTIVE" },
      select: { id: true },
    });
    created.push(agency.id);
    const business = await db.business.create({
      data: { agencyId: agency.id, slug: `biz-${suffix}`, name: "Commerce", status: "ACTIVE" },
      select: { id: true },
    });
    const call = await db.call.create({
      data: {
        agencyId: agency.id,
        businessId: business.id,
        providerCallSid: `CA${suffix}`,
        fromE164: "+15145558888",
        toE164: "+15145550001",
        startedAt: new Date("2026-08-19T14:00:00Z"),
      },
      select: { id: true },
    });
    return { agencyId: agency.id, businessId: business.id, callId: call.id };
  });
}

function recordASecond(): DualChannelRecorder {
  const recorder = new DualChannelRecorder();
  for (let i = 0; i < 50; i += 1) recorder.pushInbound(new Uint8Array(160).fill(0x40));
  recorder.pushOutbound(new Uint8Array(160).fill(0x50));
  return recorder;
}

suite("dépôt d'un enregistrement", () => {
  it("chiffre, dépose et référence en base", async () => {
    const seeded = await seed();
    const store = createMemoryStore();

    const result = await storeRecording({
      ctx: { agencyId: seeded.agencyId, businessId: seeded.businessId },
      store,
      masterKeyBase64,
      encryptionKeyId: "test-key",
      callId: seeded.callId,
      startedAt: new Date("2026-08-19T14:00:00Z"),
      retentionDays: 90,
      recording: recordASecond().finish(),
    });

    expect(result?.key).toBe(
      recordingKey({
        agencyId: seeded.agencyId,
        businessId: seeded.businessId,
        callId: seeded.callId,
        startedAt: new Date("2026-08-19T14:00:00Z"),
      }),
    );

    const row = await withPlatform("vérification", async (db) =>
      db.recording.findUnique({ where: { callId: seeded.callId } }),
    );
    expect(row).toMatchObject({ mimeType: "audio/wav", encryptionKeyId: "test-key" });
    // 19 août + 90 jours.
    expect(row?.purgeAt.toISOString().slice(0, 10)).toBe("2026-11-17");
  });

  it("dépose un contenu illisible sans la clé, et relisible avec", async () => {
    const seeded = await seed();
    const store = createMemoryStore();

    await storeRecording({
      ctx: { agencyId: seeded.agencyId, businessId: seeded.businessId },
      store,
      masterKeyBase64,
      encryptionKeyId: "test-key",
      callId: seeded.callId,
      startedAt: new Date("2026-08-19T14:00:00Z"),
      retentionDays: 90,
      recording: recordASecond().finish(),
    });

    const stored = [...store.entries.values()][0]!;
    // Un objet volé dans le seau ne contient pas de WAV lisible.
    expect(stored.toString("ascii", 0, 4)).not.toBe("RIFF");

    const row = await withPlatform("vérification", async (db) =>
      db.recording.findUniqueOrThrow({ where: { callId: seeded.callId } }),
    );
    const clear = open(stored, Buffer.from(row.dataKeyCiphertext), masterKey);
    expect(readWavHeader(clear)).toMatchObject({ channels: 2, sampleRate: 8_000 });
    expect(readWavHeader(clear).durationSeconds).toBeCloseTo(1, 1);
  });

  it("ne dépose rien quand aucun audio n'a été capté", async () => {
    const seeded = await seed();
    const store = createMemoryStore();

    const result = await storeRecording({
      ctx: { agencyId: seeded.agencyId, businessId: seeded.businessId },
      store,
      masterKeyBase64,
      encryptionKeyId: "test-key",
      callId: seeded.callId,
      startedAt: new Date("2026-08-19T14:00:00Z"),
      retentionDays: 90,
      recording: new DualChannelRecorder().finish(),
    });

    expect(result).toBeNull();
    expect(store.entries.size).toBe(0);
  });

  it("est idempotent : un second dépôt remplace au lieu de dupliquer", async () => {
    const seeded = await seed();
    const store = createMemoryStore();
    const args = {
      ctx: { agencyId: seeded.agencyId, businessId: seeded.businessId },
      store,
      masterKeyBase64,
      encryptionKeyId: "test-key",
      callId: seeded.callId,
      startedAt: new Date("2026-08-19T14:00:00Z"),
      retentionDays: 90,
    };

    await storeRecording({ ...args, recording: recordASecond().finish() });
    await storeRecording({ ...args, recording: recordASecond().finish() });

    const count = await withPlatform("vérification", async (db) =>
      db.recording.count({ where: { callId: seeded.callId } }),
    );
    expect(count).toBe(1);
  });

  it("échoue avec une clé maître de mauvaise taille plutôt que de déposer en clair", async () => {
    const seeded = await seed();
    await expect(
      storeRecording({
        ctx: { agencyId: seeded.agencyId, businessId: seeded.businessId },
        store: createMemoryStore(),
        masterKeyBase64: Buffer.alloc(16).toString("base64"),
        encryptionKeyId: "test-key",
        callId: seeded.callId,
        startedAt: new Date("2026-08-19T14:00:00Z"),
        retentionDays: 90,
        recording: recordASecond().finish(),
      }),
    ).rejects.toThrow(/clé maître invalide/);
  });
});
