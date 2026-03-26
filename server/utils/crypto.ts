import crypto from "node:crypto";
import env from "@server/env";

/**
 * Compare two strings in constant time to prevent timing attacks.
 *
 * @param a The first string to compare
 * @param b The second string to compare
 * @returns Whether the strings are equal
 */
export function safeEqual(a?: string, b?: string) {
  if (!a || !b) {
    return false;
  }
  if (a.length !== b.length) {
    return false;
  }

  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/**
 * Hash a string using SHA-256.
 *
 * @param input The input string to hash
 * @returns The hashed input
 */
export function hash(input: string) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

const GCM_IV_LENGTH = 12;
const GCM_TAG_LENGTH = 16;

/**
 * Derives the 32-byte field-encryption key from the application SECRET_KEY.
 * Fails loudly if SECRET_KEY is not configured – never fall back to a
 * hardcoded default, as that would make encrypted fields recoverable on any
 * installation that forgets to set the secret.
 *
 * @returns a 32-byte key suitable for AES-256.
 * @throws Error when SECRET_KEY is unset.
 */
function getFieldEncryptionKey(): Buffer {
  if (!env.SECRET_KEY) {
    throw new Error(
      "SECRET_KEY must be set before using field encryption helpers"
    );
  }
  return crypto
    .createHash("sha256")
    .update(env.SECRET_KEY)
    .update("field-encryption")
    .digest();
}

/**
 * Encrypts a string value for storage in the database using AES-256-GCM.
 * Output format is `base64(iv || authTag || ciphertext)`.
 *
 * @param value The plaintext string to encrypt.
 * @returns Base64-encoded IV, auth tag and ciphertext.
 */
export function encryptValue(value: string): string {
  const key = getFieldEncryptionKey();
  const iv = crypto.randomBytes(GCM_IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]).toString("base64");
}

/**
 * Decrypts a value previously encrypted with {@link encryptValue}.
 *
 * @param encrypted Base64-encoded IV, auth tag and ciphertext.
 * @returns The original plaintext string.
 * @throws Error when the ciphertext has been tampered with.
 */
export function decryptValue(encrypted: string): string {
  const key = getFieldEncryptionKey();
  const buffer = Buffer.from(encrypted, "base64");
  const iv = buffer.subarray(0, GCM_IV_LENGTH);
  const authTag = buffer.subarray(
    GCM_IV_LENGTH,
    GCM_IV_LENGTH + GCM_TAG_LENGTH
  );
  const ciphertext = buffer.subarray(GCM_IV_LENGTH + GCM_TAG_LENGTH);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
