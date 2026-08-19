import { withTenant } from "@rezar/db";
import type { TranscriptChunk } from "@rezar/voice";
import type { StreamTokenClaims } from "./stream-token";

/**
 * Écriture de la transcription PENDANT l'appel, par lots de deux secondes.
 *
 * Deux bénéfices : le tableau de bord montre l'appel en direct, et le
 * post-traitement n'attend pas une transcription par lots après coup — le
 * résumé part quelques secondes après le raccrochage, pas quelques minutes.
 *
 * Un lot perdu ne casse rien : les segments sont indépendants et le texte
 * complet est recomposé à la clôture.
 */
const FLUSH_INTERVAL_MS = 2_000;
const MAX_BATCH = 50;

export class TranscriptWriter {
  private buffer: TranscriptChunk[] = [];
  private timer: NodeJS.Timeout | null = null;
  private transcriptId: string | null = null;

  constructor(
    private readonly claims: StreamTokenClaims,
    private readonly callStartedAt: number,
  ) {
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
  }

  push(chunk: TranscriptChunk): void {
    if (!chunk.isFinal) return;
    this.buffer.push(chunk);
    if (this.buffer.length >= MAX_BATCH) void this.flush();
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;
    const batch = this.buffer;
    this.buffer = [];

    const ctx = { agencyId: this.claims.agencyId, businessId: this.claims.businessId };
    await withTenant(ctx, async (db) => {
      if (!this.transcriptId) {
        const transcript = await db.transcript.upsert({
          where: { callId: this.claims.callId },
          create: {
            agencyId: this.claims.agencyId,
            businessId: this.claims.businessId,
            callId: this.claims.callId,
            fullText: "",
            // Recalculé à la clôture depuis la rétention du commerce.
            purgeAt: new Date(this.callStartedAt + 365 * 24 * 60 * 60 * 1_000),
          },
          update: {},
          select: { id: true },
        });
        this.transcriptId = transcript.id;
      }

      await db.transcriptSegment.createMany({
        data: batch.map((chunk) => ({
          agencyId: this.claims.agencyId,
          businessId: this.claims.businessId,
          transcriptId: this.transcriptId as string,
          speaker: chunk.speaker,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          text: chunk.text,
        })),
      });
    }).catch(() => {
      // Un lot perdu ne doit jamais interrompre l'appel en cours.
    });
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
