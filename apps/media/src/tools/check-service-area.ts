import { checkServiceArea, type ToolInput } from "@rezar/core";
import type { CallBundle } from "../load-bundle";

/** Réponse volontairement verbeuse : l'agent doit savoir quoi DIRE, pas juste
 *  si c'est vrai. Un « hors zone » sec fait raccrocher ; une proposition de
 *  rappel garde le contact. */
export async function checkServiceAreaTool(
  bundle: CallBundle,
  args: ToolInput<"check_service_area">,
): Promise<unknown> {
  // Un commerce sans zone configurée dessert tout : on ne bloque pas un
  // appelant à cause d'une configuration incomplète.
  if (bundle.serviceAreas.length === 0) {
    return { served: true, note: "aucune restriction de zone configurée" };
  }

  const verdict = checkServiceArea(bundle.serviceAreas, {
    postalCode: args.postalCode ?? null,
    city: args.city ?? null,
  });

  if (verdict.served) {
    return {
      served: true,
      area: verdict.areaLabel,
      travelFeeCents: verdict.travelFeeCents,
      note:
        verdict.travelFeeCents != null
          ? "des frais de déplacement s'appliquent, mentionne-les"
          : null,
    };
  }

  switch (verdict.reason) {
    case "INSUFFICIENT_ADDRESS":
      return {
        served: null,
        note: "adresse insuffisante : demande la ville ou les trois premiers caractères du code postal",
      };
    default:
      return {
        served: false,
        note: "hors zone : dis-le simplement, propose de prendre les coordonnées pour un rappel, ne raccroche pas",
      };
  }
}
