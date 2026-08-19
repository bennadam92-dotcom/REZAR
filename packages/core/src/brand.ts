/**
 * Résolution de la marque blanche.
 *
 * Règle : marque du commerce, sinon marque par défaut de l'agence, sinon
 * repli plateforme. Le repli plateforme n'est PAS le nom de la plateforme —
 * c'est un habillage neutre. Le commerce ne doit jamais voir mon nom, y
 * compris quand une agence a mal configuré son compte.
 */

export interface BrandRecord {
  id: string;
  businessId: string | null;
  displayName: string;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
  backgroundColor: string;
  textColor: string;
  emailFromName: string;
  emailFromAddress: string;
  emailReplyTo: string | null;
  smsSenderId: string | null;
  supportUrl: string | null;
  reportFooterText: string | null;
}

export type ResolvedBrand = Omit<BrandRecord, "id" | "businessId"> & {
  source: "BUSINESS" | "AGENCY" | "NEUTRAL_FALLBACK";
};

/** Habillage neutre. Aucune mention de la plateforme, volontairement. */
export const NEUTRAL_BRAND: Omit<BrandRecord, "id" | "businessId"> = {
  displayName: "Service de réception d'appels",
  logoUrl: null,
  primaryColor: "#1F2937",
  accentColor: "#4B5563",
  backgroundColor: "#FFFFFF",
  textColor: "#111827",
  emailFromName: "Réception d'appels",
  emailFromAddress: "no-reply@localhost",
  emailReplyTo: null,
  smsSenderId: null,
  supportUrl: null,
  reportFooterText: null,
};

export function resolveBrand(brands: readonly BrandRecord[], businessId: string): ResolvedBrand {
  const forBusiness = brands.find((b) => b.businessId === businessId);
  if (forBusiness) return { ...strip(forBusiness), source: "BUSINESS" };

  const agencyDefault = brands.find((b) => b.businessId === null);
  if (agencyDefault) return { ...strip(agencyDefault), source: "AGENCY" };

  return { ...NEUTRAL_BRAND, source: "NEUTRAL_FALLBACK" };
}

function strip(brand: BrandRecord): Omit<BrandRecord, "id" | "businessId"> {
  const { id: _id, businessId: _businessId, ...rest } = brand;
  return rest;
}
