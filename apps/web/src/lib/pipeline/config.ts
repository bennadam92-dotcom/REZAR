import { fallbackSummary, type ProviderTariff, type Summarizer } from "@rezar/core";
import { openAiSummarizer } from "@/lib/summary/openai";

/** Tarifs fournisseurs, en micro-cents. Lus dans l'environnement plutôt que
 *  codés en dur : ils changent, et la marge par appel doit rester juste sans
 *  redéploiement. */
export function defaultTariff(): ProviderTariff {
  return {
    telephonyPerMinute: micros("TARIFF_TELEPHONY_PER_MINUTE_MICROS", 850n),
    transferPerMinute: micros("TARIFF_TRANSFER_PER_MINUTE_MICROS", 1_300n),
    smsPerSegment: micros("TARIFF_SMS_PER_SEGMENT_MICROS", 790n),
    storagePerGbMonth: micros("TARIFF_STORAGE_PER_GB_MONTH_MICROS", 1_500n),
  };
}

export function defaultSummarizer(): Summarizer {
  const apiKey = process.env["OPENAI_API_KEY"];
  if (!apiKey) {
    // Sans clé, le repli déterministe : le propriétaire reçoit un résumé
    // imparfait plutôt que rien du tout.
    return { id: "fallback", async summarize(input) { return fallbackSummary(input); } };
  }
  return openAiSummarizer({
    apiKey,
    model: process.env["OPENAI_SUMMARY_MODEL"] ?? "gpt-4.1-mini",
  });
}

function micros(name: string, fallback: bigint): bigint {
  const raw = process.env[name];
  if (!raw) return fallback;
  try {
    return BigInt(raw);
  } catch {
    return fallback;
  }
}
