import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateDataKey, open, seal, unwrapKey, wrapKey } from "../src/envelope";
import { amzDate, presignUrl, signRequest, uriEncode } from "../src/sigv4";
import { agentAudioKey, recordingKey } from "../src/keys";
import { createMemoryStore } from "../src/client";

const masterKey = randomBytes(32);

describe("chiffrement enveloppe", () => {
  it("fait un aller-retour", () => {
    const plaintext = Buffer.from("audio de l'appel");
    const sealed = seal(plaintext, masterKey);
    expect(open(sealed.body, sealed.wrappedKey, masterKey)).toEqual(plaintext);
  });

  it("ne laisse jamais le contenu en clair dans le corps chiffré", () => {
    const sealed = seal(Buffer.from("mon numéro de carte"), masterKey);
    expect(sealed.body.toString("utf8")).not.toContain("carte");
  });

  it("utilise une clé de données différente à chaque enregistrement", () => {
    const a = seal(Buffer.from("x"), masterKey);
    const b = seal(Buffer.from("x"), masterKey);
    // Deux enregistrements identiques ne produisent pas le même chiffré :
    // compromettre l'un n'aide pas à lire l'autre.
    expect(a.wrappedKey.equals(b.wrappedKey)).toBe(false);
    expect(a.body.equals(b.body)).toBe(false);
  });

  it("détecte une altération d'un seul octet", () => {
    const sealed = seal(Buffer.from("audio de l'appel"), masterKey);
    const tampered = Buffer.from(sealed.body);
    tampered.writeUInt8(tampered.readUInt8(tampered.length - 1) ^ 0x01, tampered.length - 1);
    // Un enregistrement corrompu doit échouer, pas être servi comme du bruit.
    expect(() => open(tampered, sealed.wrappedKey, masterKey)).toThrow();
  });

  it("détecte une altération de l'IV", () => {
    const sealed = seal(Buffer.from("audio"), masterKey);
    const tampered = Buffer.from(sealed.body);
    tampered.writeUInt8(tampered.readUInt8(0) ^ 0x01, 0);
    expect(() => open(tampered, sealed.wrappedKey, masterKey)).toThrow();
  });

  it("refuse une autre clé maître", () => {
    const sealed = seal(Buffer.from("audio"), masterKey);
    expect(() => open(sealed.body, sealed.wrappedKey, randomBytes(32))).toThrow();
  });

  it("refuse un contenu tronqué", () => {
    expect(() => open(Buffer.alloc(10), Buffer.alloc(60), masterKey)).toThrow(/tronqué/);
  });

  it("emballe et déballe une clé de données", () => {
    const dataKey = generateDataKey();
    expect(unwrapKey(wrapKey(dataKey, masterKey), masterKey)).toEqual(dataKey);
  });

  it("refuse une clé emballée de taille invalide", () => {
    expect(() => unwrapKey(Buffer.alloc(12), masterKey)).toThrow(/invalide/);
  });

  it("permet la rotation de la clé maître sans rechiffrer l'audio", () => {
    // C'est l'intérêt de l'enveloppe : seule la clé de données est rechiffrée.
    const sealed = seal(Buffer.from("audio volumineux"), masterKey);
    const dataKey = unwrapKey(sealed.wrappedKey, masterKey);

    const newMasterKey = randomBytes(32);
    const rewrapped = wrapKey(dataKey, newMasterKey);

    expect(open(sealed.body, rewrapped, newMasterKey)).toEqual(Buffer.from("audio volumineux"));
  });
});

describe("signature AWS SigV4", () => {
  // Vecteur de la documentation AWS, « Signature Calculation for Presigned URL ».
  const credentials = {
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1",
    service: "s3",
  };

  it("reproduit la signature de référence AWS", () => {
    const url = presignUrl({
      host: "examplebucket.s3.amazonaws.com",
      path: "/test.txt",
      credentials,
      expiresInSeconds: 86_400,
      now: new Date("2013-05-24T00:00:00Z"),
    });
    expect(url).toContain(
      "X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
  });

  it("place tous les paramètres attendus", () => {
    const url = presignUrl({
      host: "compte.r2.cloudflarestorage.com",
      path: "/bucket/recordings/a/b/appel.wav.enc",
      credentials,
      expiresInSeconds: 900,
      now: new Date("2026-08-19T14:00:00Z"),
    });
    expect(url).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
    expect(url).toContain("X-Amz-Expires=900");
    expect(url).toContain("X-Amz-Date=20260819T140000Z");
    // Le secret ne doit jamais apparaître dans l'URL remise au navigateur.
    expect(url).not.toContain(credentials.secretAccessKey);
  });

  it("change de signature dès que la clé change", () => {
    const base = {
      host: "h.example.com",
      path: "/b/k",
      credentials,
      expiresInSeconds: 900,
      now: new Date("2026-08-19T14:00:00Z"),
    };
    expect(presignUrl(base)).not.toBe(presignUrl({ ...base, path: "/b/autre" }));
  });

  it("encode les caractères que encodeURIComponent laisse passer", () => {
    // S3 attend ! ' ( ) * encodés : une clé contenant une apostrophe casserait
    // sinon la signature.
    expect(uriEncode("a'b(c)d!e*f")).toBe("a%27b%28c%29d%21e%2Af");
    expect(uriEncode("a/b")).toBe("a%2Fb");
    expect(uriEncode("a/b", false)).toBe("a/b");
    expect(uriEncode("café")).toBe("caf%C3%A9");
  });

  it("formate la date au format AMZ", () => {
    expect(amzDate(new Date("2026-08-19T14:05:09.123Z"))).toEqual({
      long: "20260819T140509Z",
      short: "20260819",
    });
  });

  it("signe une requête PUT dans les en-têtes", () => {
    const headers = signRequest({
      method: "PUT",
      host: "compte.r2.cloudflarestorage.com",
      path: "/bucket/objet.bin",
      body: Buffer.from("contenu"),
      credentials,
      now: new Date("2026-08-19T14:00:00Z"),
      headers: { "content-type": "application/octet-stream" },
    });
    expect(headers["authorization"]).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\//);
    expect(headers["x-amz-content-sha256"]).toHaveLength(64);
    expect(headers["authorization"]).toContain("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date");
  });

  it("change la signature quand le corps change", () => {
    const base = {
      method: "PUT" as const,
      host: "h.example.com",
      path: "/b/k",
      credentials,
      now: new Date("2026-08-19T14:00:00Z"),
    };
    const a = signRequest({ ...base, body: Buffer.from("a") });
    const b = signRequest({ ...base, body: Buffer.from("b") });
    expect(a["authorization"]).not.toBe(b["authorization"]);
  });
});

describe("nommage des objets", () => {
  it("préfixe par agence puis commerce", () => {
    const key = recordingKey({
      agencyId: "ag1",
      businessId: "biz1",
      callId: "call1",
      startedAt: new Date("2026-08-19T14:00:00Z"),
    });
    // Purger une agence devient une suppression par préfixe.
    expect(key).toBe("recordings/ag1/biz1/2026-08-19/call1.wav.enc");
  });

  it("indexe l'audio pré-rendu par version de configuration", () => {
    // Publier une nouvelle version invalide le cache sans purge explicite.
    expect(
      agentAudioKey({ agencyId: "ag1", agentConfigVersionId: "v7", clipName: "greeting" }),
    ).toBe("agent-audio/ag1/v7/greeting.ulaw");
  });
});

describe("store en mémoire", () => {
  it("stocke, relit et supprime", async () => {
    const store = createMemoryStore();
    await store.put("a/b", Buffer.from("x"));
    expect(await store.get("a/b")).toEqual(Buffer.from("x"));
    await store.delete("a/b");
    expect(await store.get("a/b")).toBeNull();
  });

  it("tolère la suppression d'une clé absente", async () => {
    const store = createMemoryStore();
    await expect(store.delete("inconnue")).resolves.toBeUndefined();
  });
});
