import { createHash } from "node:crypto";
import type { RecordingResult } from "@rezar/audio";
import type { TenantContext } from "@rezar/core";
import { withTenant } from "@rezar/db";
import { parseMasterKey, recordingKey, seal, type ObjectStore } from "@rezar/storage";

/**
 * Dépôt d'un enregistrement.
 *
 * Ordre volontaire : **l'objet est écrit dans le stockage AVANT la ligne en
 * base.** Dans l'autre sens, un échec de l'écriture laisserait une ligne qui
 * promet un fichier inexistant, et le tableau de bord servirait un lien mort
 * au propriétaire.
 *
 * L'inverse — un objet sans ligne — est rattrapable : une règle de cycle de
 * vie côté fournisseur le supprime après la rétention maximale.
 */
/** Prisma attend un `Uint8Array` adossé à un `ArrayBuffer`, pas un `Buffer`
 *  Node dont le tampon sous-jacent peut être partagé. La copie est explicite. */
function toBytes(buffer: Buffer): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(buffer.length));
  out.set(buffer);
  return out;
}

export async function storeRecording(params: {
  ctx: TenantContext;
  store: ObjectStore;
  masterKeyBase64: string;
  encryptionKeyId: string;
  callId: string;
  startedAt: Date;
  retentionDays: number;
  recording: RecordingResult;
}): Promise<{ key: string; sizeBytes: number } | null> {
  if (params.recording.wav.length <= 44) return null; // aucun audio capté

  const masterKey = parseMasterKey(params.masterKeyBase64);
  const sealed = seal(params.recording.wav, masterKey);
  masterKey.fill(0);

  const key = recordingKey({
    agencyId: params.ctx.agencyId,
    businessId: params.ctx.businessId ?? "inconnu",
    callId: params.callId,
    startedAt: params.startedAt,
  });

  await params.store.put(key, sealed.body, "application/octet-stream");

  const checksum = createHash("sha256").update(params.recording.wav).digest("hex");
  const purgeAt = new Date(
    params.startedAt.getTime() + params.retentionDays * 24 * 60 * 60 * 1_000,
  );

  await withTenant(params.ctx, async (db) => {
    await db.recording.upsert({
      where: { callId: params.callId },
      create: {
        agencyId: params.ctx.agencyId,
        businessId: params.ctx.businessId ?? "",
        callId: params.callId,
        storageBucket: "recordings",
        storageKey: key,
        mimeType: "audio/wav",
        durationSeconds: Math.round(params.recording.durationSeconds),
        sizeBytes: sealed.body.length,
        checksumSha256: checksum,
        encryptionKeyId: params.encryptionKeyId,
        dataKeyCiphertext: toBytes(sealed.wrappedKey),
        encryptionIv: toBytes(sealed.iv),
        purgeAt,
      },
      update: {
        storageKey: key,
        sizeBytes: sealed.body.length,
        checksumSha256: checksum,
        dataKeyCiphertext: toBytes(sealed.wrappedKey),
        encryptionIv: toBytes(sealed.iv),
        purgeAt,
      },
    });
  });

  return { key, sizeBytes: sealed.body.length };
}
