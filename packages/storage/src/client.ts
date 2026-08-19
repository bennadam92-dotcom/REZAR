import { presignUrl, signRequest, type Credentials } from "./sigv4";

/**
 * Client de stockage compatible S3 (Cloudflare R2).
 *
 * R2 plutôt que S3 : pas de frais de sortie. Un rapport mensuel fait
 * télécharger des enregistrements, et la sortie serait le premier poste de
 * coût.
 */

export interface StorageConfig {
  endpoint: string; // ex. <account>.r2.cloudflarestorage.com
  bucket: string;
  credentials: Credentials;
}

export interface ObjectStore {
  put(key: string, body: Buffer, contentType?: string): Promise<void>;
  delete(key: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  /** URL temporaire remise au navigateur. Jamais un lien permanent. */
  signedUrl(key: string, expiresInSeconds: number, now?: Date): string;
}

export function createObjectStore(config: StorageConfig): ObjectStore {
  const path = (key: string): string => `/${config.bucket}/${key}`;

  return {
    async put(key, body, contentType = "application/octet-stream"): Promise<void> {
      const headers = signRequest({
        method: "PUT",
        host: config.endpoint,
        path: path(key),
        body,
        credentials: config.credentials,
        now: new Date(),
        headers: { "content-type": contentType, "content-length": String(body.length) },
      });

      const response = await fetch(`https://${config.endpoint}${path(key)}`, {
        method: "PUT",
        headers,
        body: new Uint8Array(body),
      });
      if (!response.ok) {
        throw new Error(`écriture ${key} refusée : ${response.status} ${await response.text()}`);
      }
    },

    async delete(key): Promise<void> {
      const body = Buffer.alloc(0);
      const headers = signRequest({
        method: "DELETE",
        host: config.endpoint,
        path: path(key),
        body,
        credentials: config.credentials,
        now: new Date(),
      });

      const response = await fetch(`https://${config.endpoint}${path(key)}`, {
        method: "DELETE",
        headers,
      });
      // 404 : l'objet est déjà parti. La purge doit être idempotente.
      if (!response.ok && response.status !== 404) {
        throw new Error(`suppression ${key} refusée : ${response.status}`);
      }
    },

    async get(key): Promise<Buffer | null> {
      const response = await fetch(this.signedUrl(key, 60));
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`lecture ${key} refusée : ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    },

    signedUrl(key, expiresInSeconds, now = new Date()): string {
      return presignUrl({
        host: config.endpoint,
        path: path(key),
        credentials: config.credentials,
        expiresInSeconds,
        now,
      });
    },
  };
}

/** Store en mémoire, pour les tests et le développement local sans compte R2. */
export function createMemoryStore(): ObjectStore & { entries: Map<string, Buffer> } {
  const entries = new Map<string, Buffer>();
  return {
    entries,
    async put(key, body) {
      entries.set(key, Buffer.from(body));
    },
    async delete(key) {
      entries.delete(key);
    },
    async get(key) {
      return entries.get(key) ?? null;
    },
    signedUrl(key, expiresInSeconds) {
      return `memory://${key}?expires=${expiresInSeconds}`;
    },
  };
}
