import { randomUUID } from "node:crypto";
import { DomainError, type ToolInput } from "@rezar/core";
import { runOnce, withTenant } from "@rezar/db";
import type { CallBundle } from "../load-bundle";

/**
 * Réservation.
 *
 * Trois protections, dans cet ordre :
 *
 * 1. **Le créneau doit avoir été proposé.** Le modèle ne réserve que ce que
 *    `lookup_availability` a réellement renvoyé. Une heure inventée est
 *    rejetée avant d'atteindre la base.
 * 2. **La base arbitre le double-booking.** La contrainte d'exclusion GiST
 *    refuse le chevauchement pour un même intervenant. Deux appelants
 *    simultanés sur le même créneau : PostgreSQL en refuse un, l'agent propose
 *    le suivant. Aucun verrou applicatif.
 * 3. **L'écriture est idempotente.** Un rejeu de l'outil, ou une reprise après
 *    coupure, ne crée pas deux rendez-vous.
 *
 * L'événement d'agenda externe et le SMS de confirmation ne sont PAS envoyés
 * ici : ils sont mis en file. L'appelant est en ligne, l'outil doit rendre la
 * main.
 */
export async function bookAppointmentTool(
  bundle: CallBundle,
  args: ToolInput<"book_appointment">,
): Promise<unknown> {
  if (!bundle.agent.bookingEnabled) {
    throw new DomainError("SLOT_TAKEN", "la réservation est désactivée pour ce commerce");
  }

  const startMs = Date.parse(args.slotStart);
  const offered = bundle.state.offeredSlots.find((slot) => slot.startMs === startMs);
  if (!offered) {
    return {
      booked: false,
      reason: "SLOT_NOT_OFFERED",
      note: "ce créneau n'a pas été proposé — rappelle lookup_availability et propose ce qu'il renvoie",
    };
  }

  const service =
    bundle.services.find((s) => s.id === (args.serviceId ?? bundle.state.serviceId)) ?? null;
  const staffMemberId =
    args.staffMemberId ?? bundle.staff.find((s) => s.isBookable)?.id ?? null;

  const estimatedValueCents =
    bundle.state.urgency === "EMERGENCY"
      ? (bundle.business.emergencyJobValueCents ?? bundle.business.averageJobValueCents)
      : bundle.business.averageJobValueCents;

  try {
    const outcome = await withTenant(bundle.ctx, async (db) =>
      runOnce(
        db,
        {
          scope: "book_appointment",
          // Un appel, un créneau : rejouer produit la même clé.
          key: `${bundle.callId}:${startMs}`,
          agencyId: bundle.agencyId,
        },
        async () => {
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

          const appointment = await db.appointment.create({
            data: {
              agencyId: bundle.agencyId,
              businessId: bundle.businessId,
              callId: bundle.callId,
              contactId: contact.id,
              serviceOfferingId: service?.id ?? null,
              staffMemberId,
              status: "PENDING_CONFIRMATION",
              startAt: new Date(offered.startMs),
              endAt: new Date(offered.endMs),
              timezone: bundle.timezone,
              customerName: args.customerName,
              customerPhoneE164: args.customerPhoneE164,
              addressLine1: args.addressLine1 ?? null,
              city: args.city ?? null,
              postalCode: args.postalCode ?? null,
              notes: args.notes ?? null,
              estimatedValueCents,
              publicTokenHash: randomUUID(),
            },
            select: { id: true },
          });

          await db.call.update({
            where: { id: bundle.callId },
            data: { outcome: "APPOINTMENT_BOOKED", contactId: contact.id, estimatedValueCents },
          });

          return { resultRef: appointment.id, value: { appointmentId: appointment.id } };
        },
      ),
    );

    bundle.state.appointmentId = outcome.resultRef;

    return {
      booked: true,
      appointmentId: outcome.resultRef,
      startsAt: new Date(offered.startMs).toISOString(),
      confirmation: bundle.state.partialAvailability
        ? "annonce le rendez-vous comme à confirmer : un texto suivra"
        : "confirme le rendez-vous et annonce le texto de confirmation",
    };
  } catch (error) {
    // 23P01 = violation de contrainte d'exclusion : le créneau vient d'être
    // pris. Ce n'est pas une erreur, c'est une information à donner à l'agent.
    if (isExclusionViolation(error)) {
      bundle.state.offeredSlots = bundle.state.offeredSlots.filter((s) => s.startMs !== startMs);
      return {
        booked: false,
        reason: "SLOT_TAKEN",
        note: "ce créneau vient d'être pris — excuse-toi brièvement et propose le suivant",
      };
    }
    throw error;
  }
}

function isExclusionViolation(error: unknown): boolean {
  const code = (error as { code?: unknown; meta?: { code?: unknown } } | null)?.code;
  const metaCode = (error as { meta?: { code?: unknown } } | null)?.meta?.code;
  return code === "23P01" || metaCode === "23P01" || String(error).includes("23P01");
}
