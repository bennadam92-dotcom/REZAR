import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Vérification de `X-Twilio-Signature`.
 *
 * Implémentée ici plutôt qu'appelée depuis le SDK pour deux raisons : la route
 * est sur le chemin critique d'un appel entrant et ne doit rien charger
 * d'inutile, et la comparaison doit être à temps constant.
 *
 * L'URL signée par Twilio est celle qu'il a appelée. Derrière le proxy Vercel
 * et un domaine d'agence en marque blanche, l'hôte vu par le code n'est pas
 * toujours celui-là : on reconstruit l'URL publique à partir des en-têtes de
 * transfert.
 */
export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + (params[key] ?? ""), url);
  return createHmac("sha1", authToken).update(Buffer.from(payload, "utf8")).digest("base64");
}

export function verifyTwilioSignature(args: {
  authToken: string;
  signature: string | null;
  url: string;
  params: Record<string, string>;
}): boolean {
  if (!args.signature) return false;
  const expected = computeTwilioSignature(args.authToken, args.url, args.params);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(args.signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Reconstruit l'URL publique appelée par Twilio. */
export function publicUrlFromRequest(request: Request): string {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedHost) url.host = forwardedHost;
  url.protocol = `${forwardedProto ?? "https"}:`;
  return url.toString();
}

export async function readTwilioForm(
  request: Request,
): Promise<{ params: Record<string, string>; raw: string }> {
  const raw = await request.text();
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(raw)) params[key] = value;
  return { params, raw };
}
