import { normalizeForMatch } from "./guardrails";
import type { PriceDisclosurePolicy } from "./guardrails";

/**
 * Recherche de service et divulgation de prix.
 *
 * C'est ici que vit le garde-fou tarifaire de la couche 1 : le modèle n'a
 * aucun prix dans son prompt, il doit passer par cet outil, et cet outil
 * décide de ce qui sort. Un montant non autorisé n'est pas « interdit par
 * consigne » — il n'est jamais produit.
 */

export interface ServiceRecord {
  id: string;
  name: string;
  description?: string | null;
  keywords?: readonly string[];
  priceDisclosure: PriceDisclosurePolicy;
  priceMinCents?: number | null;
  priceMaxCents?: number | null;
  priceNote?: string | null;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  isEmergencyEligible: boolean;
  isBookable: boolean;
}

export interface ServiceMatch {
  service: ServiceRecord;
  score: number;
}

/** Correspondance par recouvrement de mots, accents ignorés. Volontairement
 *  simple : la base de services d'un commerce compte une dizaine d'entrées,
 *  pas dix mille. */
export function findServices(
  services: readonly ServiceRecord[],
  query: string,
  limit = 3,
): ServiceMatch[] {
  const terms = tokenize(query);
  if (terms.length === 0) return [];

  return services
    .map((service) => {
      const haystack = tokenize(
        [service.name, service.description ?? "", ...(service.keywords ?? [])].join(" "),
      );
      const hits = terms.filter((t) => haystack.some((h) => tokensRelated(t, h)));
      const exact = normalizeForMatch(service.name) === normalizeForMatch(query) ? 1 : 0;
      return { service, score: hits.length / terms.length + exact };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.service.name.localeCompare(b.service.name))
    .slice(0, limit);
}

export type PriceDisclosure =
  | { kind: "NONE"; reason: "POLICY" | "NO_PRICE_SET" | "RANGE_INCOMPLETE" }
  | { kind: "EXACT"; amountCents: number; note: string | null }
  | { kind: "RANGE"; minCents: number; maxCents: number; note: string | null };

/**
 * Ce que l'agent a le droit de dire du prix de ce service.
 *
 * `allowPriceQuotes` est un interrupteur général au niveau du commerce : quand
 * il est à faux, aucun montant ne sort, quelle que soit la politique du
 * service. Le réglage le plus restrictif gagne toujours.
 */
export function disclosePrice(
  service: ServiceRecord,
  options: { allowPriceQuotes: boolean },
): PriceDisclosure {
  if (!options.allowPriceQuotes || service.priceDisclosure === "NEVER") {
    return { kind: "NONE", reason: "POLICY" };
  }

  const min = service.priceMinCents ?? null;
  const max = service.priceMaxCents ?? null;
  const note = service.priceNote ?? null;

  if (min === null && max === null) return { kind: "NONE", reason: "NO_PRICE_SET" };

  if (service.priceDisclosure === "RANGE_ONLY") {
    // Une fourchette exige ses deux bornes. Avec une seule, l'agent
    // prononcerait de fait un prix ferme — exactement ce que la politique
    // cherche à empêcher.
    if (min === null || max === null) return { kind: "NONE", reason: "RANGE_INCOMPLETE" };
    return { kind: "RANGE", minCents: min, maxCents: max, note };
  }

  if (min !== null && max !== null && min !== max) {
    return { kind: "RANGE", minCents: min, maxCents: max, note };
  }
  return { kind: "EXACT", amountCents: (min ?? max) as number, note };
}

/** Montants que l'agent est autorisé à prononcer pour ce service. Alimente la
 *  détection a posteriori de la couche 3 (`checkPriceGuardrail`). */
export function authorizedAmountsCents(disclosure: PriceDisclosure): number[] {
  switch (disclosure.kind) {
    case "EXACT":
      return [disclosure.amountCents];
    case "RANGE":
      return [disclosure.minCents, disclosure.maxCents];
    default:
      return [];
  }
}

/** Deux jetons se correspondent s'ils sont identiques, ou si l'un est le
 *  préfixe de l'autre à partir de cinq caractères — ce qui couvre les pluriels
 *  et les formes fléchies.
 *
 *  La règle laxiste « l'un contient l'autre » produisait des faux positifs
 *  coûteux : « réparer » contient « par », et l'appelant se voyait proposer
 *  une « inspection par caméra ». */
function tokensRelated(a: string, b: string): boolean {
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length >= 5 && longer.startsWith(shorter);
}

function tokenize(text: string): string[] {
  return normalizeForMatch(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
}
