import type { BusyInterval, TenantContext } from "@rezar/core";
import { withTenant } from "@rezar/db";
import type { BusySource } from "./provider";

/** Nos propres rendez-vous. Toujours consultée, toujours faisant autorité :
 *  c'est la seule source dont l'indisponibilité empêcherait de réserver. */
export function internalBusySource(
  ctx: TenantContext,
  staffMemberId: string | null,
): BusySource {
  return {
    id: "internal",
    label: "Agenda Rezar",
    async fetchBusy(range): Promise<BusyInterval[]> {
      const appointments = await withTenant(ctx, async (db) =>
        db.appointment.findMany({
          where: {
            status: { in: ["PENDING_CONFIRMATION", "CONFIRMED", "RESCHEDULED"] },
            startAt: { lt: new Date(range.toMs) },
            endAt: { gt: new Date(range.fromMs) },
            ...(staffMemberId ? { staffMemberId } : {}),
          },
          select: { startAt: true, endAt: true },
        }),
      );
      return appointments.map((a) => ({
        startMs: a.startAt.getTime(),
        endMs: a.endAt.getTime(),
      }));
    },
  };
}
