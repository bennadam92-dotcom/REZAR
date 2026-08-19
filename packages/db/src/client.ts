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

let instance: PrismaClient | null = null;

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

function client(): PrismaClient {
  if (globalThis.__rezarPrisma) return globalThis.__rezarPrisma;
  if (!instance) {
    instance = create();
    if (process.env["NODE_ENV"] !== "production") globalThis.__rezarPrisma = instance;
  }
  return instance;
}

/**
 * Instanciation paresseuse.
 *
 * Importer ce module ne doit PAS exiger une base de données. Sans cela, tout
 * fichier qui importe `@rezar/db` — même sans jamais l'utiliser — refuse de se
 * charger hors production, et les tests purs deviennent impossibles à lancer
 * sans un PostgreSQL en marche.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const actual = client() as unknown as Record<string | symbol, unknown>;
    const value = actual[property];
    return typeof value === "function" ? value.bind(actual) : value;
  },
});
