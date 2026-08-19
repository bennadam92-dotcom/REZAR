import { createMemoryStore, createObjectStore, type ObjectStore } from "@rezar/storage";

let store: ObjectStore | null = null;

/** Sans configuration R2, un store mémoire : le développement local tourne
 *  sans compte Cloudflare, et un appel n'échoue jamais faute de stockage. */
export function objectStore(): ObjectStore {
  if (store) return store;

  const endpoint = process.env["R2_ENDPOINT"];
  const bucket = process.env["R2_BUCKET"];
  const accessKeyId = process.env["R2_ACCESS_KEY_ID"];
  const secretAccessKey = process.env["R2_SECRET_ACCESS_KEY"];

  store =
    endpoint && bucket && accessKeyId && secretAccessKey
      ? createObjectStore({
          endpoint,
          bucket,
          credentials: { accessKeyId, secretAccessKey, region: "auto", service: "s3" },
        })
      : createMemoryStore();

  return store;
}
