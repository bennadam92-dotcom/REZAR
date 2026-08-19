import { agentAudioKey } from "@rezar/storage";
import { withPlatform } from "@rezar/db";
import { CLIP_NAMES } from "@/lib/audio/clips";
import { defaultSynthesizer } from "@/lib/audio/synth";
import { objectStore } from "@/lib/storage";
import { inngest } from "../client";

/**
 * Pré-rendu des clips audio d'une version de configuration.
 *
 * Déclenché à la publication d'une `AgentConfigVersion`, jamais pendant un
 * appel. C'est tout l'intérêt : la synthèse peut prendre deux secondes, elle
 * est payée une fois pour des milliers d'appels — et l'appelant n'entend aucun
 * blanc au décrochage.
 *
 * L'accueil porte l'annonce d'enregistrement en première phrase. Elle est donc
 * jouée avant tout traitement, ce que la conformité exige, sans coûter une
 * milliseconde de latence puisqu'elle occupe le démarrage de la session vocale.
 */
export const renderAgentAudio = inngest.createFunction(
  { id: "render-agent-audio", retries: 3, concurrency: { limit: 5 } },
  { event: "agent-config/published" },
  async ({ event, step }) => {
    const { agentConfigVersionId } = event.data;

    const config = await step.run("load-config", async () =>
      withPlatform("pré-rendu audio : chargement", async (db) => {
        const version = await db.agentConfigVersion.findUnique({
          where: { id: agentConfigVersionId },
          select: {
            agencyId: true,
            business: {
              select: {
                primaryLocale: true,
                recordingMode: true,
                recordingAnnouncementFr: true,
                recordingAnnouncementEn: true,
                agentConfig: {
                  select: {
                    voiceId: true,
                    greetingFr: true,
                    greetingEn: true,
                    uncertaintyFallbackText: true,
                  },
                },
              },
            },
          },
        });
        return version;
      }),
    );

    if (!config) return { rendered: 0, reason: "version introuvable" };

    const english = config.business.primaryLocale.startsWith("EN");
    const agent = config.business.agentConfig;
    const greeting = (english ? agent?.greetingEn : agent?.greetingFr) ?? defaultGreeting(english);

    // L'annonce d'enregistrement précède l'accueil, dans la même piste audio.
    const announcement =
      config.business.recordingMode === "DISABLED"
        ? null
        : ((english
            ? config.business.recordingAnnouncementEn
            : config.business.recordingAnnouncementFr) ?? defaultAnnouncement(english));

    const clips: Record<string, string> = {
      greeting: [announcement, greeting].filter(Boolean).join(" "),
      ...CLIP_NAMES.filter((name) => name !== "greeting").reduce<Record<string, string>>(
        (acc, name) => {
          acc[name] = fillerText(name, english, agent?.uncertaintyFallbackText ?? null);
          return acc;
        },
        {},
      ),
    };

    const synthesizer = defaultSynthesizer();
    if (!synthesizer) return { rendered: 0, reason: "synthèse non configurée" };

    let rendered = 0;
    for (const [clipName, text] of Object.entries(clips)) {
      if (!text.trim()) continue;
      await step.run(`render-${clipName}`, async () => {
        const audio = await synthesizer.synthesize(text, agent?.voiceId ?? "alloy");
        await objectStore().put(
          agentAudioKey({
            agencyId: config.agencyId,
            agentConfigVersionId,
            clipName,
          }),
          Buffer.from(audio),
          "audio/basic",
        );
        return { clipName, bytes: audio.length };
      });
      rendered += 1;
    }

    return { rendered };
  },
);

function defaultGreeting(english: boolean): string {
  return english
    ? "Hello, how can I help you today?"
    : "Bonjour, comment puis-je vous aider aujourd'hui ?";
}

function defaultAnnouncement(english: boolean): string {
  return english
    ? "This call is recorded for quality purposes."
    : "Cet appel est enregistré à des fins de qualité.";
}

function fillerText(clipName: string, english: boolean, fallbackText: string | null): string {
  switch (clipName) {
    case "filler.checking_calendar":
      return english ? "One moment, let me check the schedule." : "Un instant, je regarde l'agenda.";
    case "filler.booking":
      return english ? "Perfect, I'm booking that now." : "Parfait, je réserve ça tout de suite.";
    case "filler.transferring":
      return english ? "One moment, I'm connecting you." : "Un instant, je vous mets en relation.";
    case "filler.apology":
      return (
        fallbackText ??
        (english
          ? "Sorry, I'm having a technical issue. Let me connect you with someone."
          : "Désolé, j'ai un souci technique. Je vous mets en relation avec quelqu'un.")
      );
    default:
      return "";
  }
}
