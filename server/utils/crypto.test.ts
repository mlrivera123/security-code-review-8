describe("crypto", () => {
  const originalEncryptionKey = process.env.ENCRYPTION_KEY;
  const originalSecretKey = process.env.SECRET_KEY;

  beforeEach(() => {
    jest.resetModules();
    process.env.ENCRYPTION_KEY = "test-encryption-key-for-crypto-spec";
    process.env.SECRET_KEY = "test-secret-key";
  });

  afterAll(() => {
    process.env.ENCRYPTION_KEY = originalEncryptionKey;
    process.env.SECRET_KEY = originalSecretKey;
  });

  it("should encrypt and decrypt values", async () => {
    const { encryptValue, decryptValue } = await import("./crypto");
    const value = "super-secret-value";

    const encrypted = encryptValue(value);

    expect(encrypted).not.toEqual(value);
    expect(decryptValue(encrypted)).toEqual(value);
  });

  it("should use a random IV for each encryption", async () => {
    const { encryptValue } = await import("./crypto");

    const first = encryptValue("same-value");
    const second = encryptValue("same-value");

    expect(first).not.toEqual(second);
  });

  it("should decrypt legacy values when ENCRYPTION_KEY is configured", async () => {
    const { decryptValue } = await import("./crypto");
    const crypto = await import("node:crypto");
    const legacyKey = Buffer.from(
      process.env.ENCRYPTION_KEY!.slice(0, 32).padEnd(32, "0"),
      "utf8"
    );
    const cipher = crypto.createCipheriv("aes-256-ecb", legacyKey, null);
    const legacyEncrypted = Buffer.concat([
      cipher.update("legacy-value", "utf8"),
      cipher.final(),
    ]).toString("base64");

    expect(decryptValue(legacyEncrypted)).toEqual("legacy-value");
  });
});
