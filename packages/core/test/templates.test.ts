import { describe, expect, it } from "vitest";
import { NEUTRAL_BRAND, resolveBrand, type BrandRecord } from "../src/brand";
import {
  countSmsSegments,
  renderBookingConfirmationSms,
  renderFailedCallAlert,
  renderOwnerAlertSms,
  renderOwnerSummaryEmail,
} from "../src/templates";
import type { CallSummary } from "../src/summary";

const brand = (over: Partial<BrandRecord> = {}): BrandRecord => ({
  id: "b1",
  businessId: null,
  displayName: "Agence Nord",
  logoUrl: null,
  primaryColor: "#111111",
  accentColor: "#222222",
  backgroundColor: "#FFFFFF",
  textColor: "#000000",
  emailFromName: "Agence Nord",
  emailFromAddress: "appels@agence-nord.ca",
  emailReplyTo: null,
  smsSenderId: null,
  supportUrl: null,
  reportFooterText: "Agence Nord — service de réception d'appels",
  ...over,
});

const summary: CallSummary = {
  summary: "Julie Roy signale un drain bouché au sous-sol.\nEau stagnante.\nRendez-vous pris.",
  intent: "prise de rendez-vous",
  urgency: "URGENT",
  lead: {
    name: "Julie Roy",
    phoneE164: "+15145558888",
    addressLine1: "12 rue Principale",
    city: "Longueuil",
    problemDescription: "Drain bouché, eau stagnante au sous-sol",
  },
  isFallback: false,
};

describe("résolution de marque", () => {
  it("préfère la marque du commerce", () => {
    const resolved = resolveBrand(
      [brand(), brand({ id: "b2", businessId: "biz", displayName: "Plomberie Tremblay" })],
      "biz",
    );
    expect(resolved).toMatchObject({ displayName: "Plomberie Tremblay", source: "BUSINESS" });
  });

  it("retombe sur la marque par défaut de l'agence", () => {
    expect(resolveBrand([brand()], "biz")).toMatchObject({
      displayName: "Agence Nord",
      source: "AGENCY",
    });
  });

  it("retombe sur un habillage NEUTRE quand l'agence n'a rien configuré", () => {
    const resolved = resolveBrand([], "biz");
    expect(resolved.source).toBe("NEUTRAL_FALLBACK");
    // Le repli ne doit surtout pas révéler la plateforme.
    expect(JSON.stringify(NEUTRAL_BRAND).toLowerCase()).not.toMatch(/rezar/);
  });
});

describe("marque blanche — aucune fuite de plateforme", () => {
  const resolved = resolveBrand([brand()], "biz");

  it("n'insère jamais le nom de la plateforme dans un message sortant", () => {
    const messages = [
      renderBookingConfirmationSms({
        brand: resolved,
        businessName: "Plomberie Tremblay",
        customerName: "Julie",
        appointment: {
          startAt: new Date("2026-08-20T14:00:00Z"),
          timezone: "America/Toronto",
          serviceName: "Débouchage",
          addressLine1: "12 rue Principale",
        },
        locale: "FR_CA",
        isTentative: false,
      }),
      renderOwnerAlertSms({
        businessName: "Plomberie Tremblay",
        summary,
        callerE164: "+15145558888",
        outcome: "APPOINTMENT_BOOKED",
        estimatedValueCents: 80_000,
        currency: "CAD",
      }),
      renderOwnerSummaryEmail({
        brand: resolved,
        businessName: "Plomberie Tremblay",
        summary,
        callerE164: "+15145558888",
        startedAt: new Date("2026-08-19T14:00:00Z"),
        durationSeconds: 180,
        timezone: "America/Toronto",
        locale: "FR_CA",
        outcome: "APPOINTMENT_BOOKED",
        appointment: null,
        estimatedValueCents: 80_000,
        currency: "CAD",
        recordingUrl: null,
        dashboardUrl: null,
      }),
    ];

    for (const message of messages) {
      const text = `${message.subject ?? ""} ${message.body}`.toLowerCase();
      expect(text).not.toMatch(/rezar/);
      expect(text).not.toMatch(/propulsé par|powered by/);
    }
  });
});

describe("SMS de confirmation", () => {
  const base = {
    brand: resolveBrand([brand()], "biz"),
    businessName: "Plomberie Tremblay",
    customerName: "Julie",
    appointment: {
      startAt: new Date("2026-08-20T14:00:00Z"),
      timezone: "America/Toronto",
      serviceName: "Débouchage",
      addressLine1: "12 rue Principale",
    },
    locale: "FR_CA",
  };

  it("confirme fermement quand la disponibilité était fiable", () => {
    const message = renderBookingConfirmationSms({ ...base, isTentative: false });
    expect(message.body).toMatch(/est confirmé/);
    expect(message.body).toContain("Plomberie Tremblay");
  });

  it("annonce « à confirmer » quand un agenda était injoignable", () => {
    const message = renderBookingConfirmationSms({ ...base, isTentative: true });
    expect(message.body).toMatch(/confirmons ce rendez-vous très bientôt/);
    expect(message.body).not.toMatch(/est confirmé/);
  });
});

describe("alerte au propriétaire", () => {
  it("met l'urgence en tête, le numéro à rappeler ensuite", () => {
    const message = renderOwnerAlertSms({
      businessName: "Plomberie Tremblay",
      summary: { ...summary, urgency: "EMERGENCY" },
      callerE164: "+15145558888",
      outcome: "TRANSFERRED_TO_HUMAN",
      estimatedValueCents: 200_000,
      currency: "CAD",
    });
    expect(message.body.startsWith("URGENT — ")).toBe(true);
    expect(message.body).toContain("+15145558888");
  });

  it("signale un appel qui a mal tourné sans prétendre le résumer", () => {
    const message = renderFailedCallAlert({
      businessName: "Plomberie Tremblay",
      callerE164: "+15145558888",
      startedAt: new Date("2026-08-19T14:00:00Z"),
      timezone: "America/Toronto",
      locale: "FR_CA",
    });
    expect(message.body).toMatch(/recommandons de le rappeler/);
  });
});

describe("courriel de résumé", () => {
  const params = {
    brand: resolveBrand([brand()], "biz"),
    businessName: "Plomberie Tremblay",
    summary,
    callerE164: "+15145558888",
    startedAt: new Date("2026-08-19T14:00:00Z"),
    durationSeconds: 180,
    timezone: "America/Toronto",
    locale: "FR_CA",
    outcome: "APPOINTMENT_BOOKED",
    appointment: null,
    estimatedValueCents: 80_000,
    currency: "CAD",
    recordingUrl: null,
    dashboardUrl: null,
  };

  it("place l'urgence dans l'objet", () => {
    const message = renderOwnerSummaryEmail({
      ...params,
      summary: { ...summary, urgency: "EMERGENCY" },
    });
    expect(message.subject?.startsWith("[URGENT] ")).toBe(true);
  });

  it("affiche la valeur estimée du contrat", () => {
    expect(renderOwnerSummaryEmail(params).body).toMatch(/800,00/);
  });

  it("signale honnêtement un résumé produit sans modèle", () => {
    const message = renderOwnerSummaryEmail({
      ...params,
      summary: { ...summary, isFallback: true },
    });
    expect(message.body).toMatch(/généré automatiquement/);
  });

  it("reprend le pied de page de la marque", () => {
    expect(renderOwnerSummaryEmail(params).body).toContain("Agence Nord — service de réception");
  });
});

describe("segments SMS", () => {
  it("compte un segment pour un message ASCII court", () => {
    expect(countSmsSegments("Rendez-vous confirme.")).toBe(1);
  });

  it("garde le GSM-7 pour les accents qui en font partie", () => {
    // « é » et « è » sont dans la table de base : 160 caractères tiennent.
    expect(countSmsSegments("é".repeat(160))).toBe(1);
  });

  it("bascule en UCS-2 sur un « ç » — le piège du français québécois", () => {
    // Un seul caractère hors table divise la capacité par plus de deux.
    expect(countSmsSegments("a".repeat(100))).toBe(1);
    expect(countSmsSegments(`ç${"a".repeat(99)}`)).toBe(2);
  });

  it("bascule aussi sur « ê » et « ô »", () => {
    for (const char of ["ê", "ô", "â", "î"]) {
      expect(countSmsSegments(`${char}${"a".repeat(99)}`)).toBe(2);
    }
  });

  it("compte double les caractères de la table d'extension", () => {
    // 80 accolades = 160 unités = encore un seul segment, tout juste.
    expect(countSmsSegments("{".repeat(80))).toBe(1);
    expect(countSmsSegments("{".repeat(81))).toBe(2);
  });

  it("découpe un long message en plusieurs segments", () => {
    expect(countSmsSegments("a".repeat(400))).toBe(3);
  });
});
