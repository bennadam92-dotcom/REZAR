import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

/** Client Prisma partagé.
 *
 *  Le rôle de connexion est déterminant pour l'isolation : l'application web et
 *  le serveur média se connectent avec un rôle membre de `rezar_app`, jamais
 *  avec le propriétaire de la base. Un rôle SUPERUSER ou BYPASSRLS contourne
 *  toutes les politiques (docs/01-modele-de-donnees.md §1).
 *
 *  Le pooler doit être en mode transaction : `SET LOCAL` n'a de sens que dans
 *  une transaction, et c'est ainsi que le contexte locataire est transmis. */

declare global {
  // eslint-disable-next-line no-var
  var __rezarPrisma: PrismaClient | undefined;
}

function create(): PrismaClient {
  const connectionString = process.env["DATABASE_URL"];
  if (!connectionString) {
    throw new Error("DATABASE_URL manquant");
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
    log: process.env["NODE_ENV"] === "development" ? ["warn", "error"] : ["error"],
  });
}

export const prisma: PrismaClient = globalThis.__rezarPrisma ?? create();

if (process.env["NODE_ENV"] !== "production") {
  globalThis.__rezarPrisma = prisma;
}
