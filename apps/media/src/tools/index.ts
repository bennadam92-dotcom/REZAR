import { TOOL_SCHEMAS, type ToolCall, type ToolName, type ToolResult } from "@rezar/core";
import type { CallBundle } from "../load-bundle";

/**
 * Exécution des outils.
 *
 * Deux garanties, dans cet ordre :
 *
 * 1. **Aucun outil ne dépasse son délai.** Le chemin audio ne peut pas
 *    attendre : au-delà du budget, on renvoie une erreur que l'agent sait
 *    traiter (« je prends votre message et on vous rappelle ») plutôt que de
 *    laisser un blanc de trois secondes.
 * 2. **Les arguments du modèle sont validés.** Un LLM produit parfois du JSON
 *    invalide ou des champs hors domaine ; la validation Zod rend l'erreur
 *    explicite et récupérable au lieu de la laisser atteindre la base.
 */
export async function executeTool(
  bundle: CallBundle,
  call: ToolCall,
  timeoutMs: number,
): Promise<ToolResult> {
  const schema = TOOL_SCHEMAS[call.name as ToolName];
  if (!schema) {
    return { callId: call.id, ok: false, error: `outil inconnu : ${call.name}`, recoverable: false };
  }

  let args: unknown;
  try {
    args = JSON.parse(call.rawArguments || "{}");
  } catch {
    return { callId: call.id, ok: false, error: "arguments illisibles", recoverable: true };
  }

  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    return {
      callId: call.id,
      ok: false,
      error: `arguments invalides : ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
      recoverable: true,
    };
  }

  try {
    const data = await withTimeout(run(bundle, call.name as ToolName, parsed.data), timeoutMs);
    return { callId: call.id, ok: true, data };
  } catch (error) {
    return {
      callId: call.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      // Récupérable : l'agent bascule sur la prise de message.
      recoverable: true,
    };
  }
}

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

/** Implémentations : étape 4, un module par outil, avec tests. */
async function run(_bundle: CallBundle, name: ToolName, _args: unknown): Promise<unknown> {
  throw new Error(`outil non implémenté : ${name}`);
}
