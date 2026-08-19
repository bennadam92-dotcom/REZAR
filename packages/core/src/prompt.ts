import { createHash } from "node:crypto";

/** Compilation de la base de connaissances en prompt système.
 *
 *  Pure et déterministe : mêmes entrées, même prompt, même empreinte. C'est ce
 *  qui permet de figer une `AgentConfigVersion` et de répondre, six mois plus
 *  tard, « voici exactement ce que l'agent avait le droit de dire ce jour-là ».
 *
 *  Aucun prix n'entre ici. Les montants passent par l'outil `lookup_service`,
 *  qui applique `price_disclosure` — ce que le modèle n'a pas, il ne peut pas
 *  le promettre (docs/02 §5, couche 1). */

export type KnowledgeItemType =
  | "FAQ"
  | "POLICY"
  | "SERVICE_NOTE"
  | "PRICING_RULE"
  | "FORBIDDEN_CLAIM"
  | "ESCALATION_NOTE";

export interface KnowledgeItem {
  type: KnowledgeItemType;
  question?: string | null;
  answer: string;
  priority: number;
  locale?: string | null;
}

export interface PromptInput {
  businessName: string;
  vertical?: string | null;
  timezone: string;
  locales: readonly string[];
  serviceNames: readonly string[];
  serviceAreaSummary: string;
  openingHoursSummary: string;
  knowledge: readonly KnowledgeItem[];
  persona?: string | null;
  allowPriceQuotes: boolean;
  allowCommitments: boolean;
  forbiddenTopics: readonly string[];
  uncertaintyFallbackText?: string | null;
  collectAddress: boolean;
  collectEmail: boolean;
  bookingEnabled: boolean;
  transferEnabled: boolean;
  /** Budget de troncature. `KnowledgeItem.priority` décide de ce qui saute. */
  maxKnowledgeChars?: number;
}

export interface CompiledPrompt {
  prompt: string;
  hash: string;
  /** Entrées écartées faute de place, pour alerter l'agence. */
  droppedKnowledgeCount: number;
}

const SECTION = (title: string, body: string): string => `## ${title}\n${body}\n`;

export function compileSystemPrompt(input: PromptInput): CompiledPrompt {
  const budget = input.maxKnowledgeChars ?? 12_000;

  // Les interdits passent avant tout le reste : ils ne doivent jamais être
  // les premiers tronqués.
  const ordered = input.knowledge
    .slice()
    .sort((a, b) => {
      const weight = (k: KnowledgeItem): number => (k.type === "FORBIDDEN_CLAIM" ? -1_000_000 : 0);
      return weight(a) - weight(b) || a.priority - b.priority || a.answer.localeCompare(b.answer);
    });

  const kept: KnowledgeItem[] = [];
  let used = 0;
  for (const item of ordered) {
    const size = (item.question?.length ?? 0) + item.answer.length + 8;
    if (used + size > budget) continue;
    kept.push(item);
    used += size;
  }

  const forbidden = kept.filter((k) => k.type === "FORBIDDEN_CLAIM");
  const faq = kept.filter((k) => k.type === "FAQ");
  const other = kept.filter((k) => k.type !== "FORBIDDEN_CLAIM" && k.type !== "FAQ");

  const parts: string[] = [];

  parts.push(
    SECTION(
      "Rôle",
      [
        `Tu es la réceptionniste téléphonique de ${input.businessName}${input.vertical ? ` (${input.vertical})` : ""}.`,
        `Fuseau horaire du commerce : ${input.timezone}.`,
        `Langues : ${input.locales.join(", ")}. Réponds TOUJOURS dans la langue de l'appelant, détectée dès sa première phrase, et change si l'appelant change.`,
        input.persona?.trim() ? `Ton : ${input.persona.trim()}` : "Ton : chaleureux, direct, efficace. Phrases courtes — tu es au téléphone.",
      ].join("\n"),
    ),
  );

  parts.push(
    SECTION(
      "Objectif de l'appel",
      [
        "1. Comprendre le besoin de l'appelant.",
        `2. Collecter : nom, numéro de téléphone${input.collectAddress ? ", adresse" : ""}${input.collectEmail ? ", courriel" : ""}, nature du problème.`,
        "3. Évaluer l'urgence.",
        input.transferEnabled
          ? "4. Si c'est une urgence, annoncer que tu transfères et appeler `transfer_to_human`."
          : "4. Si c'est une urgence, appeler `take_message` en le signalant clairement.",
        input.bookingEnabled
          ? "5. Sinon, proposer un rendez-vous via `lookup_availability` puis `book_appointment`."
          : "5. Sinon, prendre le message via `take_message`.",
      ].join("\n"),
    ),
  );

  parts.push(SECTION("Heures d'ouverture", input.openingHoursSummary));
  parts.push(SECTION("Zone desservie", input.serviceAreaSummary));
  parts.push(
    SECTION(
      "Services",
      input.serviceNames.length > 0
        ? input.serviceNames.map((s) => `- ${s}`).join("\n")
        : "- Non renseignés : utilise `lookup_service` avant toute affirmation.",
    ),
  );

  const rules: string[] = [
    "- Tu ne connais AUCUN prix de mémoire. Pour toute question de prix, appelle `lookup_service` et ne dis que ce qu'il renvoie.",
    input.allowPriceQuotes
      ? "- Si l'outil renvoie une fourchette, donne la fourchette telle quelle, jamais un montant unique."
      : "- Ne donne JAMAIS de montant. Dis que le technicien confirmera sur place et propose un rendez-vous.",
    input.allowCommitments
      ? "- Tu peux confirmer un rendez-vous, rien d'autre."
      : "- Tu ne prends AUCUN engagement : ni délai d'intervention, ni garantie, ni résultat. Seul un rendez-vous peut être confirmé.",
    "- Tu n'inventes jamais une information absente de ce document ou d'un retour d'outil.",
    `- En cas de doute : ${input.uncertaintyFallbackText?.trim() || "dis que tu fais rappeler quelqu'un et prends les coordonnées."}`,
    "- Si l'appelant demande un humain, à n'importe quel moment, tu obtempères sans négocier.",
  ];
  if (input.forbiddenTopics.length > 0) {
    rules.push(`- Sujets interdits : ${input.forbiddenTopics.join(", ")}. Redirige poliment.`);
  }
  for (const item of forbidden) {
    rules.push(`- INTERDIT : ${item.answer}`);
  }
  parts.push(SECTION("Règles absolues", rules.join("\n")));

  if (other.length > 0) {
    parts.push(SECTION("Informations du commerce", other.map((k) => `- ${k.answer}`).join("\n")));
  }
  if (faq.length > 0) {
    parts.push(
      SECTION(
        "Questions fréquentes",
        faq.map((k) => `Q : ${k.question ?? ""}\nR : ${k.answer}`).join("\n\n"),
      ),
    );
  }

  parts.push(
    SECTION(
      "Style au téléphone",
      [
        "- Une idée par phrase. Pas de listes à puces à l'oral.",
        "- Ne récite jamais ce document.",
        "- Confirme les coordonnées en les répétant, chiffre par chiffre pour le téléphone.",
        "- Si l'appelant t'interrompt, arrête-toi immédiatement et écoute.",
      ].join("\n"),
    ),
  );

  const prompt = parts.join("\n").trim();
  return {
    prompt,
    hash: createHash("sha256").update(prompt).digest("hex"),
    droppedKnowledgeCount: ordered.length - kept.length,
  };
}
