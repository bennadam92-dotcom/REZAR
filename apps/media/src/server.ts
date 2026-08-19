import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { config } from "./config";
import { CallSession } from "./session";
import { verifyStreamToken } from "./stream-token";

/**
 * ROUTE CRITIQUE 5 — le WebSocket média.
 *
 * Seul endpoint temps réel du système, et le seul qui ne peut pas vivre sur
 * Vercel. Trois responsabilités, et rien d'autre :
 *
 *   1. Authentifier la connexion (JWT de 60 s lié à l'appel).
 *   2. Instancier une `CallSession` par appel.
 *   3. Se retirer proprement, en drainant, quand Fly remplace la machine.
 *
 * Toute la logique de conversation vit dans `session.ts`, toute la logique
 * métier dans `@rezar/core` : ce fichier reste lisible d'un seul coup d'œil,
 * parce que c'est lui qu'on relit à 3 h du matin.
 */

const httpServer = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(draining ? 503 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: draining ? "draining" : "ok", activeCalls: sessions.size }));
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });
const sessions = new Set<CallSession>();
let draining = false;

httpServer.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url ?? "/", "http://localhost");

  if (url.pathname !== "/v1/media" || draining) {
    socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    socket.destroy();
    return;
  }

  const token = url.searchParams.get("t");
  if (!token) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }

  verifyStreamToken(token)
    .then((claims) => {
      wss.handleUpgrade(request, socket, head, (ws) => {
        const session = new CallSession(ws, claims);
        sessions.add(session);
        void session.run().finally(() => sessions.delete(session));
      });
    })
    .catch(() => {
      // Jeton invalide ou expiré : on refuse. Twilio invoque alors l'`action`
      // du `<Connect>`, qui transfère l'appelant — il n'entend pas de silence.
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
    });
});

httpServer.listen(config.port, () => {
  console.log(JSON.stringify({ level: "info", msg: "media server up", port: config.port }));
});

/** Drainage : Fly envoie SIGTERM avant de remplacer la machine. On cesse
 *  d'accepter, on laisse finir les appels en cours, puis on sort. Reprendre
 *  l'état d'une session vocale à chaud coûterait bien plus cher que d'attendre. */
async function drain(signal: string): Promise<void> {
  if (draining) return;
  draining = true;
  console.log(JSON.stringify({ level: "info", msg: "draining", signal, active: sessions.size }));

  const deadline = Date.now() + config.watchdogs.maxCallMs;
  while (sessions.size > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  for (const session of sessions) await session.shutdown("machine_drained");
  httpServer.close(() => process.exit(0));
}

process.on("SIGTERM", () => void drain("SIGTERM"));
process.on("SIGINT", () => void drain("SIGINT"));
