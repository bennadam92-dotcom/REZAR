import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Chiffrement enveloppe des enregistrements.
 *
 * Chaque enregistrement a SA propre clé de données, jetable. Cette clé est
 * elle-même chiffrée par la clé maître, et c'est la version chiffrée qui est
 * stockée en base. Conséquences concrètes :
 *
 * - la base ne contient jamais de clé exploitable ;
 * - faire tourner la clé maître ne demande pas de rechiffrer des téraoctets
 *   d'audio, seulement les clés de données ;
 * - la compromission d'un enregistrement n'expose pas les autres.
 *
 * AES-256-GCM : le chiffrement et l'authentification en une passe. Une
 * altération d'un seul octet du fichier fait échouer le déchiffrement au lieu
 * de produire du bruit — un enregistrement corrompu doit être détecté, pas
 * servi au propriétaire.
 */

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface SealedPayload {
  /** iv ‖ tag ‖ chiffré. C'est l'octet-pour-octet qui part dans le stockage. */
  body: Buffer;
  iv: Buffer;
  /** Clé de données chiffrée par la clé maître : à stocker en base. */
  wrappedKey: Buffer;
}

export function generateDataKey(): Buffer {
  return randomBytes(KEY_BYTES);
}

export function parseMasterKey(base64: string): Buffer {
  const key = Buffer.from(base64, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(`clé maître invalide : ${key.length} octets au lieu de ${KEY_BYTES}`);
  }
  return key;
}

/** Chiffre un contenu et emballe sa clé. La clé de données n'est jamais
 *  renvoyée en clair : l'appelant n'en a pas besoin. */
export function seal(plaintext: Buffer, masterKey: Buffer): SealedPayload {
  const dataKey = generateDataKey();
  const iv = randomBytes(IV_BYTES);

  const cipher = createCipheriv(ALGORITHM, dataKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const wrappedKey = wrapKey(dataKey, masterKey);
  dataKey.fill(0);

  return { body: Buffer.concat([iv, tag, ciphertext]), iv, wrappedKey };
}

export function open(body: Buffer, wrappedKey: Buffer, masterKey: Buffer): Buffer {
  if (body.length < IV_BYTES + TAG_BYTES) {
    throw new Error("contenu chiffré tronqué");
  }
  const iv = body.subarray(0, IV_BYTES);
  const tag = body.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = body.subarray(IV_BYTES + TAG_BYTES);

  const dataKey = unwrapKey(wrappedKey, masterKey);
  try {
    const decipher = createDecipheriv(ALGORITHM, dataKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } finally {
    dataKey.fill(0);
  }
}

export function wrapKey(dataKey: Buffer, masterKey: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, masterKey, iv);
  const wrapped = Buffer.concat([cipher.update(dataKey), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), wrapped]);
}

export function unwrapKey(wrappedKey: Buffer, masterKey: Buffer): Buffer {
  if (wrappedKey.length !== IV_BYTES + TAG_BYTES + KEY_BYTES) {
    throw new Error("clé de données emballée invalide");
  }
  const iv = wrappedKey.subarray(0, IV_BYTES);
  const tag = wrappedKey.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = wrappedKey.subarray(IV_BYTES + TAG_BYTES);

  const decipher = createDecipheriv(ALGORITHM, masterKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/** Comparaison à temps constant, pour les jetons d'accès aux enregistrements. */
export function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
