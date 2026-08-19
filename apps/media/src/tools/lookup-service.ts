import {
  authorizedAmountsCents,
  disclosePrice,
  findServices,
  formatCents,
  type ToolInput,
} from "@rezar/core";
import type { CallBundle } from "../load-bundle";

/**
 * Seule source de prix autorisée.
 *
 * Le modèle n'a aucun montant dans son prompt. Ce qui sort d'ici est
 * exactement ce qu'il a le droit de prononcer — et les montants renvoyés sont
 * mémorisés pour que la détection a posteriori puisse repérer un chiffre
 * inventé (couche 3 des garde-fous).
 */
export async function lookupServiceTool(
  bundle: CallBundle,
  args: ToolInput<"lookup_service">,
): Promise<unknown> {
  const matches = findServices(bundle.services, args.query, 3);

  if (matches.length === 0) {
    return {
      services: [],
      note: "aucun service ne correspond : ne devine pas, propose de prendre le message pour un rappel",
    };
  }

  // Le meilleur candidat devient le service courant de l'appel : il pilote la
  // durée des créneaux proposés ensuite.
  bundle.state.serviceId = matches[0]?.service.id ?? null;

  const authorized: number[] = [];
  const services = matches.map(({ service }) => {
    const price = disclosePrice(service, { allowPriceQuotes: bundle.agent.allowPriceQuotes });
    authorized.push(...authorizedAmountsCents(price));

    return {
      id: service.id,
      name: service.name,
      durationMinutes: service.durationMinutes,
      isEmergencyEligible: service.isEmergencyEligible,
      price: describe(price, bundle.currency),
    };
  });

  bundle.state.authorizedAmountsCents = authorized;
  return { services };
}

function describe(
  price: ReturnType<typeof disclosePrice>,
  currency: string,
): Record<string, unknown> {
  switch (price.kind) {
    case "EXACT":
      return {
        disclosable: true,
        say: formatCents(price.amountCents, currency),
        note: price.note,
      };
    case "RANGE":
      return {
        disclosable: true,
        say: `entre ${formatCents(price.minCents, currency)} et ${formatCents(price.maxCents, currency)}`,
        note: price.note,
        warning: "donne la fourchette telle quelle, jamais un montant unique",
      };
    default:
      return {
        disclosable: false,
        say: null,
        instruction:
          "tu n'as pas le droit de donner de prix pour ce service — dis que le technicien confirmera sur place et propose un rendez-vous",
      };
  }
}
