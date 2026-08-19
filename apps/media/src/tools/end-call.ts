import type { ToolInput } from "@rezar/core";
import { withTenant } from "@rezar/db";
import type { CallBundle } from "../load-bundle";

/** Conclusion propre. L'issue posée ici évite que la route de repli prenne la
 *  fermeture du flux pour un plantage — et donc qu'un appel réussi soit compté
 *  `FAILED_FALLBACK` dans le rapport mensuel. */
export async function endCallTool(
  bundle: CallBundle,
  args: ToolInput<"end_call">,
): Promise<unknown> {
  const outcome = mapOutcome(args.reason, bundle);

  await withTenant(bundle.ctx, async (db) => {
    await db.call.update({
      where: { id: bundle.callId },
      data: { outcome },
    });
  });

  return { ending: true, note: "salue brièvement, puis arrête de parler" };
}

function mapOutcome(
  reason: ToolInput<"end_call">["reason"],
  bundle: CallBundle,
): "APPOINTMENT_BOOKED" | "QUALIFIED_LEAD" | "INFO_ONLY" | "SPAM_OR_ROBOCALL" {
  // Un rendez-vous pris prime sur tout le reste : c'est l'issue qui compte.
  if (bundle.state.appointmentId) return "APPOINTMENT_BOOKED";
  if (reason === "SPAM") return "SPAM_OR_ROBOCALL";
  if (bundle.state.contactId) return "QUALIFIED_LEAD";
  return "INFO_ONLY";
}
