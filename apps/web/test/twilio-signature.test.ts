import { describe, expect, it } from "vitest";
import {
  computeTwilioSignature,
  publicUrlFromRequest,
  verifyTwilioSignature,
} from "../src/lib/twilio/signature";

const TOKEN = "12345678901234567890123456789012";
const URL_ = "https://agence.exemple.ca/api/voice/incoming";
const PARAMS = { CallSid: "CA123", From: "+15145550001", To: "+15145559001" };

describe("signature Twilio", () => {
  it("accepte une signature valide", () => {
    const signature = computeTwilioSignature(TOKEN, URL_, PARAMS);
    expect(verifyTwilioSignature({ authToken: TOKEN, signature, url: URL_, params: PARAMS })).toBe(
      true,
    );
  });

  it("refuse quand un paramètre a été altéré", () => {
    const signature = computeTwilioSignature(TOKEN, URL_, PARAMS);
    expect(
      verifyTwilioSignature({
        authToken: TOKEN,
        signature,
        url: URL_,
        params: { ...PARAMS, From: "+15145550999" },
      }),
    ).toBe(false);
  });

  it("refuse quand l'URL diffère", () => {
    const signature = computeTwilioSignature(TOKEN, URL_, PARAMS);
    expect(
      verifyTwilioSignature({
        authToken: TOKEN,
        signature,
        url: `${URL_}?x=1`,
        params: PARAMS,
      }),
    ).toBe(false);
  });

  it("refuse une signature absente", () => {
    expect(
      verifyTwilioSignature({ authToken: TOKEN, signature: null, url: URL_, params: PARAMS }),
    ).toBe(false);
  });

  it("refuse une signature de longueur différente sans planter", () => {
    expect(
      verifyTwilioSignature({ authToken: TOKEN, signature: "court", url: URL_, params: PARAMS }),
    ).toBe(false);
  });

  it("est insensible à l'ordre des paramètres", () => {
    const a = computeTwilioSignature(TOKEN, URL_, { b: "2", a: "1" });
    const b = computeTwilioSignature(TOKEN, URL_, { a: "1", b: "2" });
    expect(a).toBe(b);
  });

  it("reconstruit l'URL publique derrière le proxy en marque blanche", () => {
    // Vercel voit son propre hôte ; Twilio a signé le domaine de l'agence.
    const request = new Request("https://rezar.vercel.app/api/voice/incoming", {
      headers: { "x-forwarded-host": "appels.agence-exemple.ca", "x-forwarded-proto": "https" },
    });
    expect(publicUrlFromRequest(request)).toBe(
      "https://appels.agence-exemple.ca/api/voice/incoming",
    );
  });
});
