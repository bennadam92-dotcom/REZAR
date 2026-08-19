import { withPlatform } from "@rezar/db";
import { objectStore } from "@/lib/storage";
import { inngest } from "../client";

/**
 * Purge des enregistrements et transcriptions expirés.
 *
 * Obligation légale, pas une tâche de ménage : la rétention annoncée au client
 * final (30 / 90 / 365 jours) doit être réellement appliquée, et vérifiable.
 *
 * L'ordre compte. Le fichier audio est supprimé du stockage AVANT la ligne en
 * base : dans le sens inverse, un échec laisserait un fichier orphelin que
 * plus rien ne référence, donc impossible à purger.
 */
export async function purgeDueRecordings(now: Date, limit = 500): Promise<number> {
  return withPlatform("purge des enregistrements", async (db) => {
    const due = await db.recording.findMany({
      where: { purgeAt: { lte: now }, purgedAt: null },
      select: { id: true, storageBucket: true, storageKey: true },
      take: limit,
    });

    const store = objectStore();
    let purged = 0;

    for (const recording of due) {
      // L'objet part du stockage AVANT que la ligne ne soit marquée. Marquer
      // d'abord laisserait, en cas d'échec, un fichier que plus rien ne
      // référence — donc impossible à purger, et la rétention promise au
      // client ne serait pas tenue.
      try {
        if (recording.storageKey) await store.delete(recording.storageKey);
      } catch {
        // La ligne reste en attente : la purge de demain réessaiera.
        continue;
      }

      await db.recording.update({
        where: { id: recording.id },
        data: { purgedAt: now, storageKey: "" },
      });
      purged += 1;
    }
    return purged;
  });
}

export async function purgeDueTranscripts(now: Date, limit = 500): Promise<number> {
  return withPlatform("purge des transcriptions", async (db) => {
    const due = await db.transcript.findMany({
      where: { purgeAt: { lte: now }, purgedAt: null },
      select: { id: true },
      take: limit,
    });

    for (const transcript of due) {
      // Les segments sont supprimés ; le texte est vidé mais la ligne reste,
      // pour que le nombre de mots et les statistiques historiques tiennent.
      await db.transcriptSegment.deleteMany({ where: { transcriptId: transcript.id } });
      await db.transcript.update({
        where: { id: transcript.id },
        data: { purgedAt: now, fullText: "", redactedText: null },
      });
    }
    return due.length;
  });
}

export const purgeExpired = inngest.createFunction(
  { id: "purge-expired", retries: 2 },
  { cron: "0 4 * * *" },
  async ({ step }) => {
    const now = new Date();
    const recordings = await step.run("purge-recordings", async () => purgeDueRecordings(now));
    const transcripts = await step.run("purge-transcripts", async () => purgeDueTranscripts(now));
    return { recordings, transcripts };
  },
);
