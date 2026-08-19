import { normalizeForMatch } from "./guardrails";

/** Zone desservie.
 *
 *  Trois modes de description qui coexistent, parce que les commerces les
 *  décrivent différemment : « les codes postaux J4B et J4C », « Longueuil,
 *  Brossard », ou « 40 km autour du garage ». */

export interface ServiceAreaRule {
  id: string;
  label: string;
  postalPrefixes: readonly string[];
  cities: readonly string[];
  centerLatitude?: number | null;
  centerLongitude?: number | null;
  radiusKm?: number | null;
  /** Faux = zone d'EXCLUSION, évaluée en premier. Sert à découper un trou dans
   *  une grande zone (« tout Montréal sauf l'île Bizard »). */
  isServed: boolean;
  travelFeeCents?: number | null;
}

export interface AddressQuery {
  postalCode?: string | null;
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export type ServiceAreaVerdict =
  | { served: true; areaId: string; areaLabel: string; travelFeeCents: number | null }
  | { served: false; reason: "EXCLUDED" | "OUT_OF_AREA" | "INSUFFICIENT_ADDRESS" };

export function checkServiceArea(
  areas: readonly ServiceAreaRule[],
  query: AddressQuery,
): ServiceAreaVerdict {
  const hasAddress =
    Boolean(query.postalCode?.trim()) ||
    Boolean(query.city?.trim()) ||
    (query.latitude != null && query.longitude != null);

  // Sans adresse on ne tranche pas : l'agent doit redemander, pas refuser.
  if (!hasAddress) return { served: false, reason: "INSUFFICIENT_ADDRESS" };

  // Les exclusions d'abord : elles gagnent toujours.
  for (const area of areas) {
    if (!area.isServed && matches(area, query)) {
      return { served: false, reason: "EXCLUDED" };
    }
  }

  for (const area of areas) {
    if (area.isServed && matches(area, query)) {
      return {
        served: true,
        areaId: area.id,
        areaLabel: area.label,
        travelFeeCents: area.travelFeeCents ?? null,
      };
    }
  }

  return { served: false, reason: "OUT_OF_AREA" };
}

function matches(area: ServiceAreaRule, query: AddressQuery): boolean {
  if (area.postalPrefixes.length > 0 && query.postalCode) {
    const normalized = normalizePostal(query.postalCode);
    if (area.postalPrefixes.some((p) => normalized.startsWith(normalizePostal(p)))) return true;
  }

  if (area.cities.length > 0 && query.city) {
    const city = normalizeForMatch(query.city);
    if (area.cities.some((c) => normalizeForMatch(c) === city)) return true;
  }

  if (
    area.radiusKm != null &&
    area.centerLatitude != null &&
    area.centerLongitude != null &&
    query.latitude != null &&
    query.longitude != null
  ) {
    const km = distanceKm(
      area.centerLatitude,
      area.centerLongitude,
      query.latitude,
      query.longitude,
    );
    if (km <= area.radiusKm) return true;
  }

  return false;
}

/** « j4b 5h2 », « J4B5H2 » et « J4B 5H2 » désignent la même adresse. */
export function normalizePostal(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Haversine. Rayon terrestre moyen : l'erreur est de l'ordre de 0,5 %, sans
 *  aucune importance face à un rayon d'intervention annoncé en dizaines de km. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371;
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
