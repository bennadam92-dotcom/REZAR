import { withTenant } from "@rezar/db";
import { resolveSession } from "@/lib/auth/session";
import { objectStore } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Durée de vie d'un lien d'écoute. Assez pour lire un appel de dix minutes,
 *  assez court pour qu'un lien copié dans un courriel expire vite. */
const LINK_TTL_SECONDS = 900;

/**
 * Accès à un enregistrement.
 *
 * Jamais de lien permanent, jamais de fichier servi par nos serveurs : une
 * redirection vers une URL signée à durée limitée.
 *
 * Trois garanties :
 * 1. le contexte locataire vient de la SESSION, jamais de l'URL — un
 *    identifiant d'appel deviné ne donne rien, RLS refuse la ligne ;
 * 2. un enregistrement purgé renvoie 410 et non 404, pour que l'interface
 *    distingue « expiré » de « jamais existé » ;
 * 3. chaque accès produit une entrée d'audit.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ callId: string }> },
): Promise<Response> {
  const { callId } = await params;

  const session = await resolveSession(request);
  if (!session) return new Response("non authentifié", { status: 401 });

  const recording = await withTenant(session.ctx, async (db) =>
    db.recording.findUnique({
      where: { callId },
      select: { id: true, storageKey: true, purgedAt: true, mimeType: true, businessId: true },
    }),
  );

  // RLS a déjà filtré : un appel d'une autre agence n'existe tout simplement
  // pas de ce point de vue.
  if (!recording) return new Response("introuvable", { status: 404 });

  if (recording.purgedAt || !recording.storageKey) {
    return new Response("enregistrement expiré selon la politique de rétention", { status: 410 });
  }

  const url = objectStore().signedUrl(recording.storageKey, LINK_TTL_SECONDS);

  await withTenant(session.ctx, async (db) => {
    await db.auditLog.create({
      data: {
        agencyId: session.ctx.agencyId,
        businessId: recording.businessId,
        actorUserId: session.userId,
        actorType: session.isPlatformAdmin ? "platform_admin" : "user",
        action: "recording.downloaded",
        targetType: "recording",
        targetId: recording.id,
        isImpersonation: session.isPlatformAdmin,
        ipAddress: request.headers.get("x-forwarded-for"),
        userAgent: request.headers.get("user-agent"),
      },
    });
  });

  return new Response(null, {
    status: 302,
    headers: { location: url, "cache-control": "no-store" },
  });
}
