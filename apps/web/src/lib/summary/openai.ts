import {
  buildSummaryPrompt,
  fallbackSummary,
  mergeKnownFields,
  type CallSummary,
  type SummaryInput,
  type Summarizer,
} from "@rezar/core";

/**
 * Résumeur adossé à un modèle, avec repli déterministe.
 *
 * Le repli n'est pas une précaution : c'est le comportement attendu. Le résumé
 * est ce que le propriétaire lit entre deux chantiers. Un courriel vide parce
 * qu'un fournisseur avait un incident vaut moins qu'un résumé imparfait.
 */
export function openAiSummarizer(config: {
  apiKey: string;
  model: string;
  timeoutMs?: number;
}): Summarizer {
  return {
    id: "openai",

    async summarize(input: SummaryInput): Promise<CallSummary> {
      try {
        const parsed = await callModel(config, input);
        return mergeKnownFields({ ...parsed, isFallback: false }, input);
      } catch {
        return fallbackSummary(input);
      }
    },
  };
}

async function callModel(
  config: { apiKey: string; model: string; timeoutMs?: number },
  input: SummaryInput,
): Promise<Omit<CallSummary, "isFallback">> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 20_000);

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: buildSummaryPrompt(input) }],
      }),
    });

    if (!response.ok) throw new Error(`résumeur ${response.status}`);

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("réponse vide");

    return parseSummary(content);
  } finally {
    clearTimeout(timer);
  }
}

/** Un modèle renvoie parfois des clés manquantes ou des valeurs hors domaine
 *  malgré le format imposé. On normalise plutôt que de faire confiance. */
export function parseSummary(raw: string): Omit<CallSummary, "isFallback"> {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const lead = (parsed["lead"] ?? {}) as Record<string, unknown>;

  const urgency = String(parsed["urgency"] ?? "STANDARD").toUpperCase();
  const allowed = ["EMERGENCY", "URGENT", "STANDARD", "LOW"] as const;

  return {
    summary: threeLines(String(parsed["summary"] ?? "")),
    intent: asString(parsed["intent"]),
    urgency: (allowed as readonly string[]).includes(urgency)
      ? (urgency as CallSummary["urgency"])
      : "STANDARD",
    lead: {
      name: asString(lead["name"]),
      phoneE164: asString(lead["phoneE164"]),
      addressLine1: asString(lead["addressLine1"]),
      city: asString(lead["city"]),
      problemDescription: asString(lead["problemDescription"]),
    },
  };
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  // Un modèle écrit volontiers « null » ou « non communiqué » plutôt que null.
  if (trimmed === "" || /^(null|n\/a|non communiqué|inconnu)$/i.test(trimmed)) return null;
  return trimmed;
}

/** Le gabarit promet trois lignes, et c'est lu sur un écran de téléphone. */
function threeLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 3)
    .join("\n");
}
