import { describe, expect, it } from "vitest";
import { luhn, redactPii } from "../src/redaction";

describe("masquage des cartes", () => {
  it("masque un numéro de carte valide, quelle que soit sa mise en forme", () => {
    for (const card of ["4539578763621486", "4539 5787 6362 1486", "4539-5787-6362-1486"]) {
      const result = redactPii(`ma carte est le ${card} merci`);
      expect(result.text).toBe("ma carte est le [carte masquée] merci");
      expect(result.redactions[0]?.kind).toBe("CARD");
    }
  });

  it("masque un Amex à 15 chiffres", () => {
    expect(redactPii("378282246310005").text).toBe("[carte masquée]");
  });

  it("n'enregistre jamais la valeur masquée", () => {
    const result = redactPii("carte 4539578763621486");
    expect(JSON.stringify(result.redactions)).not.toMatch(/4539/);
  });
});

describe("faux positifs — la partie qui compte", () => {
  it("ne masque pas un numéro de téléphone", () => {
    for (const phone of ["5145550001", "514 555 0001", "+1 514 555 0001", "1-514-555-0001"]) {
      expect(redactPii(`appelez-moi au ${phone}`).text).toContain(phone);
    }
  });

  it("ne masque pas un code postal ni une adresse", () => {
    expect(redactPii("12 rue Principale, J4B 5H2").text).toBe("12 rue Principale, J4B 5H2");
  });

  it("ne masque pas une heure, une date ou un montant", () => {
    const text = "rendez-vous le 19 août 2026 à 14 h 30, environ 300 $";
    expect(redactPii(text).text).toBe(text);
  });

  it("ne masque pas un numéro de facture à 16 chiffres invalide selon Luhn", () => {
    // Sans la vérification de Luhn, tout identifiant à 16 chiffres sauterait.
    expect(luhn("1234567812345678")).toBe(false);
    expect(redactPii("facture 1234567812345678").text).toContain("1234567812345678");
  });
});

describe("NAS et suites longues", () => {
  it("masque un numéro d'assurance sociale valide", () => {
    // 046454286 est un NAS de test, valide selon Luhn.
    expect(redactPii("mon nas est 046 454 286").text).toBe("mon nas est [NAS masqué]");
  });

  it("masque toute suite de plus de 19 chiffres", () => {
    expect(redactPii("12345678901234567890123").text).toBe("[numéro masqué]");
  });
});

describe("Luhn", () => {
  it("valide et invalide correctement", () => {
    expect(luhn("4539578763621486")).toBe(true);
    expect(luhn("4539578763621487")).toBe(false);
    expect(luhn("")).toBe(false);
    expect(luhn("0")).toBe(false);
  });
});
