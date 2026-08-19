import { withPlatform } from "@rezar/db";
import type { TenantContext } from "@rezar/core";

/**
 * Résolution de la session en contexte locataire.
 *
 * Le contexte vient de l'adhésion portée par la session, JAMAIS d'un paramètre
 * de requête. C'est la règle qui empêche un utilisateur de lire les appels
 * d'une autre agence en changeant un identifiant dans l'URL.
 */
export interface AppSession {
  userId: string;
  ctx: TenantContext;
  role: string;
  isPlatformAdmin: boolean;
}

const COOKIE_NAME = "rezar_session";

export async function resolveSession(request: Request): Promise<AppSession | null> {
  const token = readCookie(request, COOKIE_NAME);
  if (!token) return null;

  return withPlatform("résolution de session", async (db) => {
    const session = await db.authSession.findUnique({
      where: { sessionToken: token },
      select: {
        expiresAt: true,
        user: { select: { id: true, isPlatformAdmin: true, deletedAt: true } },
        membership: {
          select: { agencyId: true, businessId: true, role: true, status: true },
        },
      },
    });

    if (!session || session.expiresAt <= new Date()) return null;
    if (session.user.deletedAt) return null;
    if (!session.membership || session.membership.status !== "ACTIVE") return null;

    return {
      userId: session.user.id,
      ctx: {
        agencyId: session.membership.agencyId,
        ...(session.membership.businessId ? { businessId: session.membership.businessId } : {}),
      },
      role: session.membership.role,
      isPlatformAdmin: session.user.isPlatformAdmin,
    } satisfies AppSession;
  }).catch(() => null);
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}
