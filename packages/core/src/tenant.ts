/** Contexte locataire, propagé jusqu'aux variables de session PostgreSQL qui
 *  pilotent les politiques RLS. Voir docs/01-modele-de-donnees.md §1. */
export interface TenantContext {
  readonly agencyId: string;
  /** undefined = session agence, accès à tous ses commerces. */
  readonly businessId?: string;
}

/** Accès transverse : tâches de fond et support plateforme. Exige en plus que
 *  le rôle PostgreSQL soit membre de rezar_admin — la variable seule ne suffit pas. */
export interface PlatformContext {
  readonly bypassRls: true;
  readonly reason: string;
  readonly actorUserId?: string;
}

export type DbContext = TenantContext | PlatformContext;

export function isPlatformContext(ctx: DbContext): ctx is PlatformContext {
  return "bypassRls" in ctx;
}
