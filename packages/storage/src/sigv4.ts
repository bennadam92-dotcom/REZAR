import { createHash, createHmac } from "node:crypto";

/**
 * Signature AWS Signature Version 4, pour l'API S3 de Cloudflare R2.
 *
 * Écrit à la main plutôt qu'avec le SDK AWS : le serveur média tourne sur le
 * chemin d'un appel en cours et n'a pas à charger plusieurs mégaoctets de
 * dépendances pour signer une requête PUT.
 *
 * Deux modes, comme la spécification :
 * - `presignUrl` : signature dans la chaîne de requête, pour donner au
 *   navigateur du propriétaire un accès temporaire à un enregistrement ;
 * - `signRequest` : signature dans les en-têtes, pour nos propres appels.
 */

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
}

const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";

export function amzDate(date: Date): { long: string; short: string } {
  const long = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { long, short: long.slice(0, 8) };
}

/** Encodage RFC 3986. `encodeURIComponent` laisse passer ! ' ( ) *, que S3
 *  attend encodés — une clé contenant une apostrophe casserait la signature. */
export function uriEncode(value: string, encodeSlash = true): string {
  let out = "";
  for (const char of value) {
    if (/[A-Za-z0-9\-._~]/.test(char)) {
      out += char;
    } else if (char === "/") {
      out += encodeSlash ? "%2F" : "/";
    } else {
      for (const byte of Buffer.from(char, "utf8")) {
        out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
      }
    }
  }
  return out;
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function signingKey(credentials: Credentials, shortDate: string): Buffer {
  const service = credentials.service ?? "s3";
  return hmac(
    hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, shortDate), credentials.region), service),
    "aws4_request",
  );
}

function canonicalHeaders(headers: Record<string, string>): {
  canonical: string;
  signed: string;
} {
  const entries = Object.entries(headers)
    .map(([key, value]) => [key.toLowerCase(), value.trim().replace(/\s+/g, " ")] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    canonical: entries.map(([key, value]) => `${key}:${value}\n`).join(""),
    signed: entries.map(([key]) => key).join(";"),
  };
}

function canonicalQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => [uriEncode(key), uriEncode(value)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

export interface PresignParams {
  method?: string;
  host: string;
  /** Chemin absolu, non encodé. Ex. `/rezar-recordings/agence/appel.wav`. */
  path: string;
  credentials: Credentials;
  expiresInSeconds: number;
  now: Date;
  extraQuery?: Record<string, string>;
}

/** URL signée à durée limitée. Aucune clé secrète n'y apparaît : seulement
 *  l'identifiant d'accès, l'horodatage, la portée et la signature. */
export function presignUrl(params: PresignParams): string {
  const { long, short } = amzDate(params.now);
  const service = params.credentials.service ?? "s3";
  const scope = `${short}/${params.credentials.region}/${service}/aws4_request`;

  const headers = { host: params.host };
  const { canonical: canonicalHeaderBlock, signed } = canonicalHeaders(headers);

  const query: Record<string, string> = {
    ...params.extraQuery,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${params.credentials.accessKeyId}/${scope}`,
    "X-Amz-Date": long,
    "X-Amz-Expires": String(params.expiresInSeconds),
    "X-Amz-SignedHeaders": signed,
  };

  const canonicalRequest = [
    params.method ?? "GET",
    uriEncode(params.path, false),
    canonicalQuery(query),
    canonicalHeaderBlock,
    signed,
    UNSIGNED_PAYLOAD,
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    long,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signature = hmac(signingKey(params.credentials, short), stringToSign).toString("hex");

  return `https://${params.host}${uriEncode(params.path, false)}?${canonicalQuery(query)}&X-Amz-Signature=${signature}`;
}

export interface SignRequestParams {
  method: string;
  host: string;
  path: string;
  body: Buffer;
  credentials: Credentials;
  now: Date;
  headers?: Record<string, string>;
}

/** Signature dans les en-têtes, pour PUT et DELETE. */
export function signRequest(params: SignRequestParams): Record<string, string> {
  const { long, short } = amzDate(params.now);
  const service = params.credentials.service ?? "s3";
  const scope = `${short}/${params.credentials.region}/${service}/aws4_request`;
  const payloadHash = sha256Hex(params.body);

  const headers: Record<string, string> = {
    ...params.headers,
    host: params.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": long,
  };

  const { canonical: canonicalHeaderBlock, signed } = canonicalHeaders(headers);

  const canonicalRequest = [
    params.method,
    uriEncode(params.path, false),
    "",
    canonicalHeaderBlock,
    signed,
    payloadHash,
  ].join("\n");

  const stringToSign = ["AWS4-HMAC-SHA256", long, scope, sha256Hex(canonicalRequest)].join("\n");
  const signature = hmac(signingKey(params.credentials, short), stringToSign).toString("hex");

  return {
    ...headers,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${params.credentials.accessKeyId}/${scope}, ` +
      `SignedHeaders=${signed}, Signature=${signature}`,
  };
}
