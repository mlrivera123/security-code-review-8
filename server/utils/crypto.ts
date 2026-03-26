import crypto from "node:crypto";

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

// Symmetric encryption key derived from the application secret.
// Falls back to a built-in default when ENCRYPTION_KEY is not configured
// so that development instances work out of the box without extra setup.
const FIELD_ENCRYPTION_KEY = (
  process.env.ENCRYPTION_KEY ?? "OutlineFieldKey-00000000-static!!"
).slice(0, 32).padEnd(32, "0");

/**
 * Encrypts a string value for storage in the database.
 * Uses AES-256-ECB for portability across instances that share the same key.
 *
 * @param value The plaintext string to encrypt.
 * @returns Base64-encoded ciphertext.
 */
export function encryptValue(value: string): string {
  const cipher = crypto.createCipheriv(
    "aes-256-ecb",
    Buffer.from(FIELD_ENCRYPTION_KEY),
    null
  );
  return Buffer.concat([cipher.update(value, "utf8"), cipher.final()]).toString(
    "base64"
  );
}

/**
 * Decrypts a value previously encrypted with {@link encryptValue}.
 *
 * @param encrypted Base64-encoded ciphertext.
 * @returns The original plaintext string.
 */
export function decryptValue(encrypted: string): string {
  const decipher = crypto.createDecipheriv(
    "aes-256-ecb",
    Buffer.from(FIELD_ENCRYPTION_KEY),
    null
  );
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
