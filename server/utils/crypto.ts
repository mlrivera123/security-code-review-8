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

const encryptionVersion = "v2";

function getEncryptionSecret(): string {
  const secret = process.env.ENCRYPTION_KEY ?? process.env.SECRET_KEY;

  if (!secret) {
    throw new Error("ENCRYPTION_KEY or SECRET_KEY is required");
  }

  return secret;
}

function getFieldEncryptionKey(): Buffer {
  return crypto
    .createHash("sha256")
    .update(getEncryptionSecret(), "utf8")
    .digest();
}

function getLegacyFieldEncryptionKey(): Buffer {
  return Buffer.from(
    process.env.ENCRYPTION_KEY!.slice(0, 32).padEnd(32, "0"),
    "utf8"
  );
}

/**
 * Encrypts a string value for storage in the database.
 * Uses AES-256-GCM with a random IV and authentication tag.
 *
 * @param value The plaintext string to encrypt.
 * @returns Versioned ciphertext payload.
 */
export function encryptValue(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    getFieldEncryptionKey(),
    iv
  );
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    encryptionVersion,
    iv.toString("base64"),
    encrypted.toString("base64"),
    tag.toString("base64"),
  ].join(":");
}

/**
 * Decrypts a value previously encrypted with {@link encryptValue}.
 *
 * @param encrypted Base64-encoded ciphertext.
 * @returns The original plaintext string.
 */
export function decryptValue(encrypted: string): string {
  if (!encrypted.startsWith(`${encryptionVersion}:`)) {
    if (!process.env.ENCRYPTION_KEY) {
      throw new Error("ENCRYPTION_KEY is required to decrypt legacy values");
    }

    const decipher = crypto.createDecipheriv(
      "aes-256-ecb",
      getLegacyFieldEncryptionKey(),
      null
    );
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }

  const [, iv, ciphertext, tag] = encrypted.split(":");
  if (!iv || !ciphertext || !tag) {
    throw new Error("Invalid encrypted value");
  }

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getFieldEncryptionKey(),
    Buffer.from(iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
