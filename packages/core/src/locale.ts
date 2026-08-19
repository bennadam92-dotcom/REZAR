/** Les locales sont stockées en énumération PostgreSQL (`FR_CA`), pas en
 *  étiquette BCP-47 (`fr-CA`). Passer la valeur brute à `Intl` lève
 *  « Incorrect locale information provided » — et fait échouer la formulation
 *  orale des créneaux, donc la prise de rendez-vous. */

const TAGS: Record<string, string> = {
  FR_CA: "fr-CA",
  EN_CA: "en-CA",
  FR_FR: "fr-FR",
  EN_US: "en-US",
};

export function localeTag(locale: string | null | undefined): string {
  if (!locale) return "fr-CA";
  const known = TAGS[locale.toUpperCase()];
  if (known) return known;
  // Déjà une étiquette BCP-47 valide ?
  try {
    return new Intl.Locale(locale).toString();
  } catch {
    return "fr-CA";
  }
}

/** Langue seule, pour les attributs `language` de TwiML et le choix de voix. */
export function languageOf(locale: string | null | undefined): "fr" | "en" {
  return localeTag(locale).startsWith("en") ? "en" : "fr";
}
