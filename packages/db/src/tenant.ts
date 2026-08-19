import { type DbContext, isPlatformContext } from "@rezar/core";
import { prisma } from "./client";
import type { Prisma } from "./generated/prisma/client";

/** Client transactionnel dont le contexte RLS est déjà posé. */
export type TenantClient = Omit<Prisma.TransactionClient, "$transaction">;

export interface TenantOptions {
  /** Défaut 10 s : au-delà, une transaction sur le chemin d'un appel en cours
   *  est déjà un incident. */
  timeoutMs?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

/**
 * Exécute `fn` avec le contexte locataire posé dans la session PostgreSQL.
 *
 * Tout accès aux données passe par ici. C'est la seule façon d'obtenir un
 * client : un `prisma.call.findMany()` direct, sans contexte, renvoie zéro
 * ligne parce que les politiques RLS refusent par défaut. Un oubli devient un
 * résultat vide et visible, pas une fuite silencieuse.
 *
 * `SET LOCAL` est portée par la transaction : la remise à zéro est garantie
 * par PostgreSQL au COMMIT comme au ROLLBACK, y compris si la connexion est
 * rendue au pooler après une exception.
 */
export async function withTenant<T>(
  ctx: DbContext,
  fn: (db: TenantClient) => Promise<T>,
  options: TenantOptions = {},
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      if (isPlatformContext(ctx)) {
        // N'a d'effet que si le rôle courant est membre de rezar_admin.
        await tx.$executeRawUnsafe("SELECT set_config('app.bypass_rls', 'on', true)");
      } else {
        // Un seul aller-retour : sur le chemin d'un appel en cours, chaque
        // requête réseau supplémentaire se paie en latence audible.
        await tx.$executeRaw`SELECT set_config('app.agency_id', ${ctx.agencyId}::text, true),
                                    set_config('app.business_id', ${ctx.businessId ?? ""}::text, true)`;
      }
      return fn(tx);
    },
    {
      timeout: options.timeoutMs ?? 10_000,
      ...(options.isolationLevel ? { isolationLevel: options.isolationLevel } : {}),
    },
  );
}

/** Accès transverse explicite, pour les tâches de fond et le support.
 *  Le paramètre `reason` est obligatoire pour que l'appel soit lisible en
 *  revue de code : un contournement discret n'existe pas. */
export async function withPlatform<T>(
  reason: string,
  fn: (db: TenantClient) => Promise<T>,
  options: TenantOptions = {},
): Promise<T> {
  return withTenant({ bypassRls: true, reason }, fn, options);
}
