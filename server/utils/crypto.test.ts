import env from "@server/env";
import { safeEqual, hash, encryptValue, decryptValue } from "./crypto";

describe("safeEqual", () => {
  it("should return true for identical strings", () => {
    expect(safeEqual("secret123", "secret123")).toBe(true);
  });

  it("should return false for different strings", () => {
    expect(safeEqual("secret123", "secret124")).toBe(false);
  });

  it("should return false when either input is undefined", () => {
    expect(safeEqual(undefined, "secret")).toBe(false);
    expect(safeEqual("secret", undefined)).toBe(false);
    expect(safeEqual(undefined, undefined)).toBe(false);
  });

  it("should return false for strings of different length", () => {
    expect(safeEqual("short", "muchlonger")).toBe(false);
  });
});

describe("hash", () => {
  it("should return a deterministic SHA-256 hex digest", () => {
    expect(hash("outline")).toEqual(hash("outline"));
    expect(hash("outline")).toHaveLength(64);
  });
});

// Regression: CWE-321/CWE-327 – AES-ECB with hardcoded key replaced by
// AES-256-GCM keyed on env.SECRET_KEY.
describe("encryptValue / decryptValue", () => {
  it("should round-trip a value", () => {
    const plaintext = "super-secret-token";
    const encrypted = encryptValue(plaintext);
    expect(encrypted).not.toEqual(plaintext);
    expect(decryptValue(encrypted)).toEqual(plaintext);
  });

  it("should produce different ciphertexts for identical plaintexts (random IV)", () => {
    // With ECB the same plaintext always yields the same ciphertext – the
    // switch to GCM with a random IV must break that pattern.
    const a = encryptValue("repeat-me");
    const b = encryptValue("repeat-me");
    expect(a).not.toEqual(b);
    expect(decryptValue(a)).toEqual("repeat-me");
    expect(decryptValue(b)).toEqual("repeat-me");
  });

  it("should reject tampered ciphertext (GCM auth tag)", () => {
    // ECB has no integrity – flipping a byte silently corrupts the
    // plaintext. GCM must fail loudly.
    const encrypted = encryptValue("integrity-check");
    const tampered = Buffer.from(encrypted, "base64");
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptValue(tampered.toString("base64"))).toThrow();
  });

  it("should derive the key from SECRET_KEY and fail if unset", () => {
    // Never fall back to a hardcoded default – encrypted fields would be
    // recoverable on any installation that forgets to set the secret.
    const original = env.SECRET_KEY;
    try {
      // @ts-expect-error – testing the failure path
      env.SECRET_KEY = undefined;
      expect(() => encryptValue("anything")).toThrow(/SECRET_KEY/);
      expect(() => decryptValue("anything")).toThrow(/SECRET_KEY/);
    } finally {
      env.SECRET_KEY = original;
    }
  });

  it("should handle empty strings", () => {
    const encrypted = encryptValue("");
    expect(decryptValue(encrypted)).toEqual("");
  });

  it("should handle unicode plaintext", () => {
    const plaintext = "héllo 世界 🔐";
    const encrypted = encryptValue(plaintext);
    expect(decryptValue(encrypted)).toEqual(plaintext);
  });
});
