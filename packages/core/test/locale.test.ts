import { describe, expect, it } from "vitest";
import { languageOf, localeTag } from "../src/locale";

describe("étiquettes de locale", () => {
  it("convertit les valeurs d'énumération PostgreSQL en BCP-47", () => {
    // Passer « FR_CA » directement à Intl lève « Incorrect locale information
    // provided » et fait échouer la formulation orale des créneaux.
    expect(localeTag("FR_CA")).toBe("fr-CA");
    expect(localeTag("EN_CA")).toBe("en-CA");
    expect(localeTag("EN_US")).toBe("en-US");
  });

  it("laisse passer une étiquette déjà valide", () => {
    expect(localeTag("fr-CA")).toBe("fr-CA");
  });

  it("retombe sur le français canadien plutôt que de planter", () => {
    expect(localeTag(null)).toBe("fr-CA");
    expect(localeTag("")).toBe("fr-CA");
    expect(localeTag("n'importe quoi !!")).toBe("fr-CA");
  });

  it("est réellement acceptée par Intl", () => {
    for (const value of ["FR_CA", "EN_CA", "FR_FR", "EN_US", "bidon"]) {
      expect(() => new Intl.DateTimeFormat(localeTag(value))).not.toThrow();
    }
  });

  it("extrait la langue pour TwiML", () => {
    expect(languageOf("EN_CA")).toBe("en");
    expect(languageOf("FR_CA")).toBe("fr");
  });
});
