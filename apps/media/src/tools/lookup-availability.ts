import { generateSlots, localeTag, zonedParts, type ToolInput } from "@rezar/core";
import { externalBusySource } from "../calendar/external";
import { internalBusySource } from "../calendar/internal";
import { collectBusy, type BusySource } from "../calendar/provider";
import type { CallBundle } from "../load-bundle";

const DEFAULT_HORIZON_DAYS = 14;
/** Les sources externes ont moins de temps que l'outil lui-même : il faut
 *  garder de la marge pour générer et formater les créneaux. */
const BUSY_TIMEOUT_MS = 700;

export async function lookupAvailabilityTool(
  bundle: CallBundle,
  args: ToolInput<"lookup_availability">,
): Promise<unknown> {
  const service =
    bundle.services.find((s) => s.id === (args.serviceId ?? bundle.state.serviceId)) ?? null;

  const now = Date.now();
  const fromMs = Math.max(now, args.earliest ? Date.parse(args.earliest) : now);
  const toMs = args.latest
    ? Date.parse(args.latest)
    : fromMs + DEFAULT_HORIZON_DAYS * 24 * 60 * 60 * 1_000;

  const staffMemberId = bundle.staff.find((s) => s.isBookable)?.id ?? null;
  const sources: BusySource[] = [
    internalBusySource(bundle.ctx, staffMemberId),
    ...bundle.calendarConnections
      .filter((c) => c.provider !== "INTERNAL")
      .map(externalBusySource),
  ];

  const { busy, degradedSources } = await collectBusy(sources, { fromMs, toMs }, BUSY_TIMEOUT_MS);
  bundle.state.partialAvailability = degradedSources.length > 0;

  const slots = generateSlots({
    fromMs,
    toMs,
    timezone: bundle.timezone,
    openingHours: bundle.openingHours,
    exceptions: bundle.hoursExceptions,
    durationMinutes: service?.durationMinutes ?? 60,
    bufferBeforeMinutes: service?.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: service?.bufferAfterMinutes ?? 15,
    busy,
    limit: args.limit,
    partOfDay: args.preferredPartOfDay,
  });

  // Mémorisés : `book_appointment` refuse tout créneau qui n'a pas été proposé
  // ici. Le modèle ne peut pas inventer une heure.
  bundle.state.offeredSlots = slots;

  if (slots.length === 0) {
    return {
      slots: [],
      note: "aucune disponibilité sur la période — propose une autre période, ou prends le message pour un rappel",
    };
  }

  return {
    slots: slots.map((slot) => ({
      startsAt: new Date(slot.startMs).toISOString(),
      say: humanize(slot.startMs, bundle.timezone, localeTag(bundle.locales[0])),
      durationMinutes: service?.durationMinutes ?? 60,
    })),
    ...(bundle.state.partialAvailability
      ? {
          warning:
            "un agenda du commerce est momentanément injoignable : annonce le créneau comme « à confirmer » et précise qu'un texto de confirmation suivra",
        }
      : {}),
  };
}

/** Formulation orale. « mercredi 19 août à 9 h », pas un horodatage ISO :
 *  le modèle doit lire ce texte, pas le reformater. */
function humanize(ms: number, timezone: string, locale: string): string {
  const parts = zonedParts(new Date(ms), timezone);
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: parts.minutesOfDay % 60 === 0 ? undefined : "2-digit",
  });
  return formatter.format(new Date(ms));
}
