import { checkServiceArea, type ToolInput } from "@rezar/core";
import { withTenant } from "@rezar/db";
import type { CallBundle } from "../load-bundle";

/**
 * Prise de message.
 *
 * C'est le filet de l'agent, et de loin l'outil le plus appelé en pratique :
 * calendrier indisponible, hors zone, demande hors catalogue, appelant pressé.
 * Il crée un `Lead` — donc quelque chose d'actionnable dans le tableau de bord,
 * pas une simple note perdue dans une transcription.
 */
export async function takeMessageTool(
  bundle: CallBundle,
  args: ToolInput<"take_message">,
): Promise<unknown> {
  bundle.state.urgency = args.urgency;

  const inArea =
    bundle.serviceAreas.length === 0
      ? true
      : checkServiceArea(bundle.serviceAreas, {
          postalCode: args.postalCode ?? null,
          city: args.city ?? null,
        }).served;

  const missingFields: string[] = [];
  if (bundle.agent.collectAddress && !args.addressLine1) missingFields.push("addressLine1");
  if (!args.city && !args.postalCode) missingFields.push("city");

  const estimatedValueCents =
    args.urgency === "EMERGENCY"
      ? (bundle.business.emergencyJobValueCents ?? bundle.business.averageJobValueCents)
      : bundle.business.averageJobValueCents;

  const leadId = await withTenant(bundle.ctx, async (db) => {
    const contact = await db.contact.upsert({
      where: {
        businessId_phoneE164: {
          businessId: bundle.businessId,
          phoneE164: args.customerPhoneE164,
        },
      },
      create: {
        agencyId: bundle.agencyId,
        businessId: bundle.businessId,
        phoneE164: args.customerPhoneE164,
        name: args.customerName,
        addressLine1: args.addressLine1 ?? null,
        city: args.city ?? null,
        postalCode: args.postalCode ?? null,
        callCount: 1,
      },
      update: { name: args.customerName, lastSeenAt: new Date() },
      select: { id: true },
    });

    const lead = await db.lead.upsert({
      where: { callId: bundle.callId },
      create: {
        agencyId: bundle.agencyId,
        businessId: bundle.businessId,
        callId: bundle.callId,
        contactId: contact.id,
        serviceOfferingId: bundle.state.serviceId,
        name: args.customerName,
        phoneE164: args.customerPhoneE164,
        addressLine1: args.addressLine1 ?? null,
        city: args.city ?? null,
        postalCode: args.postalCode ?? null,
        problemDescription: args.problemDescription,
        urgency: args.urgency,
        isInServiceArea: inArea,
        estimatedValueCents,
        missingFields,
      },
      update: {
        // Un second appel à l'outil pendant la même conversation corrige le
        // lead : l'appelant a précisé son problème, ou ce qui semblait
        // ordinaire s'est révélé une urgence. Tous les champs sont réécrits,
        // y compris la valeur estimée.
        name: args.customerName,
        phoneE164: args.customerPhoneE164,
        addressLine1: args.addressLine1 ?? null,
        city: args.city ?? null,
        postalCode: args.postalCode ?? null,
        problemDescription: args.problemDescription,
        urgency: args.urgency,
        isInServiceArea: inArea,
        estimatedValueCents,
        missingFields,
      },
      select: { id: true },
    });

    await db.call.update({
      where: { id: bundle.callId },
      data: {
        // On n'écrase pas un rendez-vous déjà pris par un simple message.
        outcome: bundle.state.appointmentId ? undefined : "QUALIFIED_LEAD",
        contactId: contact.id,
        urgency: args.urgency,
        estimatedValueCents,
      },
    });

    return lead.id;
  });

  bundle.state.contactId = leadId;

  return {
    recorded: true,
    note:
      args.urgency === "EMERGENCY"
        ? "message enregistré et marqué urgent : le propriétaire est alerté immédiatement"
        : "message enregistré : annonce un rappel, sans promettre de délai précis",
    missingFields,
  };
}
