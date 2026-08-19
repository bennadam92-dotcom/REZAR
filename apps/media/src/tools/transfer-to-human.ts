import { evaluateEscalation, type ToolInput } from "@rezar/core";
import { withTenant } from "@rezar/db";
import type { CallBundle, StaffRef } from "../load-bundle";

/**
 * Transfert vers un humain.
 *
 * Conception importante : **cet outil ne compose aucun numéro.** Il inscrit la
 * cible sur l'appel, puis demande la fermeture du flux média. C'est la route
 * `/api/voice/fallback?stage=stream` qui produit le `<Dial>`.
 *
 * Pourquoi ce détour plutôt qu'un appel à l'API Twilio depuis ici : le
 * transfert emprunte alors exactement le même chemin TwiML que le repli sur
 * plantage. Un seul code produit du `<Dial>`, donc un seul code à avoir
 * raison, et le comportement en cas de non-réponse (boîte vocale) est
 * automatiquement le même dans les deux cas.
 *
 * Le triage reste déterministe : le modèle a classé l'urgence, la table de
 * règles décide de la cible et du délai.
 */
export interface TransferOutcome {
  transferring: boolean;
  targetE164?: string;
  timeoutSeconds?: number;
  note: string;
}

export async function transferToHumanTool(
  bundle: CallBundle,
  args: ToolInput<"transfer_to_human">,
): Promise<TransferOutcome> {
  bundle.state.urgency = args.urgency;

  if (!bundle.agent.transferEnabled) {
    return {
      transferring: false,
      note: "le transfert est désactivé pour ce commerce — prends le message avec take_message",
    };
  }

  const decision = evaluateEscalation(bundle.escalationRules, {
    urgency: args.urgency,
    callerText: args.reason,
    serviceId: bundle.state.serviceId,
    isAfterHours: bundle.isAfterHours,
  });

  const target = resolveTarget(bundle, decision?.transferToStaffMemberId ?? null, decision?.transferToE164 ?? null);

  if (!target) {
    return {
      transferring: false,
      note: "aucun numéro de transfert configuré — prends le message avec take_message et signale l'urgence",
    };
  }

  const timeoutSeconds = decision?.transferTimeoutSeconds ?? 20;

  await withTenant(bundle.ctx, async (db) => {
    await db.call.update({
      where: { id: bundle.callId },
      data: {
        transferAttempted: true,
        transferToE164: target,
        transferReason: args.reason.slice(0, 500),
        transferTimeoutSec: timeoutSeconds,
        urgency: args.urgency,
      },
    });
  });

  await bundle.logEvent("TRANSFER_ATTEMPTED", Date.now() - bundle.callStartedAtMs, {
    target,
    ruleId: decision?.ruleId ?? null,
    urgency: args.urgency,
  });

  return {
    transferring: true,
    targetE164: target,
    timeoutSeconds,
    note: "annonce le transfert en une phrase courte, puis arrête de parler — la mise en relation se fait juste après",
  };
}

/** Cible du transfert, par ordre de préférence : celle décidée par la règle,
 *  puis le personnel joignable par priorité, puis le propriétaire. */
function resolveTarget(
  bundle: CallBundle,
  staffMemberId: string | null,
  explicitE164: string | null,
): string | null {
  if (explicitE164) return explicitE164;

  if (staffMemberId) {
    const member = bundle.staff.find((s) => s.id === staffMemberId);
    if (member?.phoneE164) return member.phoneE164;
  }

  const reachable = bundle.staff
    .filter((s: StaffRef) => s.phoneE164)
    .sort((a, b) => a.transferPriority - b.transferPriority || Number(b.isOwner) - Number(a.isOwner));

  return reachable[0]?.phoneE164 ?? bundle.business.ownerPhoneE164 ?? null;
}
