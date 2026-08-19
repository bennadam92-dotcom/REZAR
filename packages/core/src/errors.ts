/** Erreurs du domaine. Chaque code correspond à un comportement de repli
 *  décrit dans docs/02-flux-appel.md, tableau des défaillances. */
export type DomainErrorCode =
  | "BUSINESS_NOT_FOUND"
  | "BUSINESS_INACTIVE"
  | "AGENCY_SUSPENDED"
  | "NUMBER_NOT_ASSIGNED"
  | "TENANT_CONTEXT_MISSING"
  | "SIGNATURE_INVALID"
  | "STREAM_TOKEN_INVALID"
  | "TOOL_TIMEOUT"
  | "SLOT_TAKEN"
  | "CALENDAR_UNAVAILABLE"
  | "NO_TRANSFER_TARGET"
  | "GUARDRAIL_VIOLATION";

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

/** Vrai quand l'appel doit basculer sur le repli téléphonique plutôt que
 *  d'être rejeté : l'appelant est en ligne, on ne le laisse jamais dans le vide. */
export function requiresCallFallback(code: DomainErrorCode): boolean {
  return (
    code === "BUSINESS_NOT_FOUND" ||
    code === "BUSINESS_INACTIVE" ||
    code === "AGENCY_SUSPENDED" ||
    code === "NUMBER_NOT_ASSIGNED" ||
    code === "STREAM_TOKEN_INVALID"
  );
}
