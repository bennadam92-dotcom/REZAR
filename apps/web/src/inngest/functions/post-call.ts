import { inngest } from "../client";

/**
 * Pipeline post-appel.
 *
 * Chaque `step.run` est repris indépendamment : un échec d'envoi de SMS ne
 * perd ni la transcription ni la ventilation des coûts. Les étapes sont
 * volontairement fines pour que la reprise soit bon marché.
 *
 * Implémentations : étape 4.
 */
export const postCall = inngest.createFunction(
  { id: "post-call", retries: 4, concurrency: { limit: 20 } },
  { event: "call/completed" },
  async ({ event, step }) => {
    const { callId } = event.data;

    await step.run("finalize-call", async () => ({ callId }));
    await step.run("close-recording", async () => ({ callId }));
    await step.run("complete-transcript", async () => ({ callId }));
    await step.run("summarize", async () => ({ callId }));

    // Les deux notifications sont parallèles : le client ne doit pas attendre
    // que le courriel du propriétaire soit parti.
    await Promise.all([
      step.run("notify-caller", async () => ({ callId })),
      step.run("notify-owner", async () => ({ callId })),
    ]);

    await step.run("compute-costs", async () => ({ callId }));
    await step.run("rollup-usage", async () => ({ callId }));

    return { callId };
  },
);
