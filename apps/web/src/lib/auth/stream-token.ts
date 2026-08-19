import { SignJWT, jwtVerify } from "jose";

/** Jeton du WebSocket média.
 *
 *  L'URL du serveur média n'est pas un secret — elle transite dans du TwiML.
 *  Le jeton l'est. Durée de 60 s, lié au `callId` ET au `providerCallSid` :
 *  rejouer l'URL sur un autre appel échoue. */

const ISSUER = "rezar/web";
const AUDIENCE = "rezar/media";
const TTL_SECONDS = 60;

export interface StreamTokenClaims {
  callId: string;
  agencyId: string;
  businessId: string;
  providerCallSid: string;
}

function secret(): Uint8Array {
  const value = process.env["MEDIA_STREAM_SECRET"];
  if (!value || value.length < 32) {
    throw new Error("MEDIA_STREAM_SECRET manquant ou trop court (32 caractères minimum)");
  }
  return new TextEncoder().encode(value);
}

export async function signStreamToken(claims: StreamTokenClaims): Promise<string> {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(claims.callId)
    .setIssuedAt()
    .setExpirationTime(`${TTL_SECONDS}s`)
    .sign(secret());
}

export async function verifyStreamToken(token: string): Promise<StreamTokenClaims> {
  const { payload } = await jwtVerify(token, secret(), {
    issuer: ISSUER,
    audience: AUDIENCE,
    clockTolerance: 5,
  });
  const claims = payload as unknown as StreamTokenClaims;
  if (!claims.callId || !claims.agencyId || !claims.businessId || !claims.providerCallSid) {
    throw new Error("jeton de flux incomplet");
  }
  return claims;
}
