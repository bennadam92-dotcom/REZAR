import type { TenantClient } from "./tenant";

export interface IdempotentOutcome<T> {
  /** Faux quand une exécution antérieure avait déjà abouti. */
  executed: boolean;
  resultRef: string | null;
  value: T | null;
}

/**
 * Exécute `fn` au plus une fois par couple (scope, key).
 *
 * Le verrou est la contrainte d'unicité elle-même : deux exécutions
 * concurrentes se battent sur l'INSERT, la perdante lit le résultat de la
 * gagnante. Aucun verrou applicatif à maintenir.
 *
 * Utilisé pour les outils de l'agent (`book_appointment` rejoué par une
 * reprise ne crée pas deux rendez-vous) et pour les étapes Inngest.
 */
export async function runOnce<T>(
  db: TenantClient,
  params: {
    scope: string;
    key: string;
    agencyId?: string | null;
    ttlMs?: number;
  },
  fn: () => Promise<{ resultRef: string | null; value: T }>,
): Promise<IdempotentOutcome<T>> {
  const expiresAt = new Date(Date.now() + (params.ttlMs ?? 7 * 24 * 60 * 60 * 1_000));

  const existing = await db.idempotencyKey.findUnique({
    where: { scope_key: { scope: params.scope, key: params.key } },
  });

  if (existing?.completedAt) {
    return { executed: false, resultRef: existing.resultRef, value: null };
  }

  if (!existing) {
    try {
      await db.idempotencyKey.create({
        data: {
          scope: params.scope,
          key: params.key,
          agencyId: params.agencyId ?? null,
          lockedAt: new Date(),
          expiresAt,
        },
      });
    } catch {
      // Course perdue : une autre exécution détient la clé.
      const winner = await db.idempotencyKey.findUnique({
        where: { scope_key: { scope: params.scope, key: params.key } },
      });
      return { executed: false, resultRef: winner?.resultRef ?? null, value: null };
    }
  }

  const { resultRef, value } = await fn();

  await db.idempotencyKey.update({
    where: { scope_key: { scope: params.scope, key: params.key } },
    data: { resultRef, completedAt: new Date() },
  });

  return { executed: true, resultRef, value };
}
