import { NonRetriableError } from "inngest";
import { withTenant } from "@rezar/db";
import {
  completeTranscript,
  computeCosts,
  loadContext,
  notifyCaller,
  notifyOwner,
  persistSummary,
  rollupUsage,
  summarize,
} from "./post-call-steps";
import { inngest } from "../client";

/**
 * Pipeline post-appel.
 *
 * Ce fichier ne contient QUE l'enchaînement. Chaque étape vit dans
 * `post-call-steps.ts`, ce qui permet de la tester contre une vraie base sans
 * démarrer Inngest — et de relire l'ordre d'un seul coup d'œil.
 *
 * Chaque `step.run` est repris indépendamment : un échec d'envoi de SMS ne
 * perd ni la transcription ni la ventilation des coûts.
 *
 * L'ordre n'est pas arbitraire. Les notifications passent APRÈS le résumé mais
 * AVANT le calcul des coûts : si la ventilation échoue, le propriétaire a déjà
 * son courriel. C'est lui le produit ; ma marge attendra le prochain essai.
 */
export const postCall = inngest.createFunction(
  { id: "post-call", retries: 4, concurrency: { limit: 20 } },
  { event: "call/completed" },
  async ({ event, step }) => {
    const { callId } = event.data;

    const context = await step.run("load-call", async () => loadContext(callId));
    if (!context) throw new NonRetriableError(`appel introuvable : ${callId}`);

    const transcript = await step.run("complete-transcript", async () =>
      completeTranscript(context),
    );

    const summary = await step.run("summarize", async () =>
      summarize(context, transcript.redactedText),
    );

    await step.run("persist-summary", async () => persistSummary(context, summary));

    // Les deux notifications sont indépendantes : le client ne doit pas
    // attendre que le courriel du propriétaire soit parti.
    await Promise.all([
      step.run("notify-caller", async () => notifyCaller(context, summary)),
      step.run("notify-owner", async () => notifyOwner(context, summary)),
    ]);

    // Un seul événement pour tous les messages de l'appel, émis par
    // `step.sendEvent` — donc durable et rejoué par Inngest lui-même si
    // l'émission échoue.
    await step.sendEvent("dispatch-queued-messages", {
      name: "call/messages.queued",
      data: { callId, agencyId: context.ctx.agencyId, businessId: context.ctx.businessId },
    });

    await step.run("compute-costs", async () => computeCosts(context));
    await step.run("rollup-usage", async () => rollupUsage(context));

    await step.run("mark-processed", async () =>
      withTenant(context.ctx, async (db) => {
        await db.call.update({
          where: { id: callId },
          data: { postProcessedAt: new Date(), postProcessAttempts: { increment: 1 } },
        });
      }),
    );

    return {
      callId,
      outcome: context.call.outcome,
      summarizer: summary.isFallback ? "fallback" : "model",
    };
  },
);
