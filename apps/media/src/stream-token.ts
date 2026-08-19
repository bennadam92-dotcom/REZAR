import { jwtVerify } from "jose";
import { config } from "./config";

export interface StreamTokenClaims {
  callId: string;
  agencyId: string;
  businessId: string;
  providerCallSid: string;
}

/** Contrepartie de apps/web/src/lib/auth/stream-token.ts.
 *  Le jeton vit 60 s et est lié à l'appel : rejouer l'URL du `<Stream>` sur un
 *  autre appel échoue. */
export async function verifyStreamToken(token: string): Promise<StreamTokenClaims> {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(config.streamSecret), {
    issuer: "rezar/web",
    audience: "rezar/media",
    clockTolerance: 5,
  });
  const claims = payload as unknown as StreamTokenClaims;
  if (!claims.callId || !claims.agencyId || !claims.businessId || !claims.providerCallSid) {
    throw new Error("jeton de flux incomplet");
  }
  return claims;
}
