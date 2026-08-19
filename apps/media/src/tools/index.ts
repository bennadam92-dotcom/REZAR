import {
  TOOL_SCHEMAS,
  type ToolCall,
  type ToolInput,
  type ToolName,
  type ToolResult,
} from "@rezar/core";
import type { CallBundle } from "../load-bundle";
import { bookAppointmentTool } from "./book-appointment";
import { checkServiceAreaTool } from "./check-service-area";
import { endCallTool } from "./end-call";
import { lookupAvailabilityTool } from "./lookup-availability";
import { lookupServiceTool } from "./lookup-service";
import { takeMessageTool } from "./take-message";
import { transferToHumanTool } from "./transfer-to-human";

/**
 * Exécution des outils.
 *
 * Deux garanties, dans cet ordre :
 *
 * 1. **Aucun outil ne dépasse son délai.** Le chemin audio ne peut pas
 *    attendre : au-delà du budget, on renvoie une erreur que l'agent sait
 *    traiter (« je prends votre message et on vous rappelle ») plutôt que de
 *    laisser un blanc de trois secondes.
 * 2. **Les arguments du modèle sont validés.** Un modèle produit parfois du
 *    JSON invalide ou des champs hors domaine ; la validation rend l'erreur
 *    explicite et récupérable au lieu de la laisser atteindre la base.
 *
 * Un dépassement de délai n'annule PAS le travail déjà lancé : une réservation
 * partie en base aboutit, et l'idempotence évite le doublon si l'agent
 * réessaie. Mieux vaut un rendez-vous confirmé par texto qu'un rendez-vous
 * perdu.
 */
export async function executeTool(
  bundle: CallBundle,
  call: ToolCall,
  timeoutMs: number,
): Promise<ToolResult> {
  if (!(call.name in TOOL_SCHEMAS)) {
    return { callId: call.id, ok: false, error: `outil inconnu : ${call.name}`, recoverable: false };
  }
  return runNamed(bundle, call.name, call.id, call.rawArguments, timeoutMs);
}

/** Le paramètre générique lie le schéma de validation et le gestionnaire à la
 *  MÊME clé d'outil : impossible de valider avec un schéma et d'exécuter un
 *  autre outil. */
async function runNamed<N extends ToolName>(
  bundle: CallBundle,
  name: N,
  callId: string,
  rawArguments: string,
  timeoutMs: number,
): Promise<ToolResult> {
  let args: unknown;
  try {
    args = JSON.parse(rawArguments || "{}");
  } catch {
    return { callId, ok: false, error: "arguments illisibles", recoverable: true };
  }

  const parsed = TOOL_SCHEMAS[name].safeParse(args);
  if (!parsed.success) {
    return {
      callId,
      ok: false,
      error: `arguments invalides : ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
      recoverable: true,
    };
  }

  try {
    const data = await withTimeout(
      HANDLERS[name](bundle, parsed.data as ToolInput<N>),
      timeoutMs,
    );
    return { callId, ok: true, data };
  } catch (error) {
    return {
      callId,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      recoverable: true,
    };
  }
}

const HANDLERS: { [N in ToolName]: (bundle: CallBundle, args: ToolInput<N>) => Promise<unknown> } = {
  check_service_area: checkServiceAreaTool,
  lookup_service: lookupServiceTool,
  lookup_availability: lookupAvailabilityTool,
  book_appointment: bookAppointmentTool,
  transfer_to_human: transferToHumanTool,
  take_message: takeMessageTool,
  end_call: endCallTool,
};

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`délai dépassé (${ms} ms)`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Vrai quand l'outil a décidé de transférer : la session doit alors fermer le
 *  flux pour que la route de repli compose le numéro. */
export function isTransferDecision(result: ToolResult): boolean {
  return (
    result.ok &&
    typeof result.data === "object" &&
    result.data !== null &&
    (result.data as { transferring?: unknown }).transferring === true
  );
}

/** Vrai quand l'agent a conclu : la session ferme le flux, sans repli. */
export function isEndDecision(result: ToolResult): boolean {
  return (
    result.ok &&
    typeof result.data === "object" &&
    result.data !== null &&
    (result.data as { ending?: unknown }).ending === true
  );
}
