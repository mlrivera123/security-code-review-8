import crypto from "node:crypto";
import JWT from "jsonwebtoken";
import fetch from "@server/utils/fetch";
import { verifyIdToken } from "./idTokenVerifier";

jest.mock("@server/utils/fetch");
const mockFetch = fetch as jest.MockedFunction<typeof fetch>;

// Generate a reusable RSA keypair for the test suite. 2048 bits is the
// minimum acceptable for RS256.
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const jwk = publicKey.export({ format: "jwk" }) as {
  kty: string;
  n: string;
  e: string;
};

const JWKS_URI = "https://idp.example.com/.well-known/jwks.json";
const ISSUER = "https://idp.example.com";
const AUDIENCE = "outline-client-id";
const KID = "test-key-1";

function mockJwks(keys: object[]) {
  mockFetch.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ keys }),
  } as unknown as Response);
}

beforeEach(() => {
  mockFetch.mockReset();
  mockJwks([{ ...jwk, kid: KID, use: "sig", alg: "RS256" }]);
});

// Regression: Architectural – OIDC id_token verification. Claims are now
// cryptographically verified against the IdP's JWKS instead of being read
// via unverified jwt.decode().
describe("verifyIdToken", () => {
  it("should accept a valid RS256 token", async () => {
    const token = JWT.sign(
      { sub: "user-123", email: "alice@example.com" },
      privateKey,
      {
        algorithm: "RS256",
        keyid: KID,
        issuer: ISSUER,
        audience: AUDIENCE,
        expiresIn: "10m",
      }
    );
    const payload = await verifyIdToken(token, JWKS_URI, ISSUER, AUDIENCE);
    expect(payload.sub).toEqual("user-123");
    expect(payload.email).toEqual("alice@example.com");
  });

  it("should reject alg=none", async () => {
    const forged = JWT.sign(
      { sub: "attacker" },
      // @ts-expect-error – jsonwebtoken accepts null for alg:none
      null,
      { algorithm: "none", issuer: ISSUER, audience: AUDIENCE }
    );
    await expect(
      verifyIdToken(forged, JWKS_URI, ISSUER, AUDIENCE)
    ).rejects.toThrow(/unsupported algorithm/i);
  });

  it("should reject symmetric HS256 (algorithm confusion)", async () => {
    // Classic attack: sign with the public key as the HMAC secret.
    const forged = JWT.sign(
      { sub: "attacker" },
      publicKey.export({ type: "spki", format: "pem" }).toString(),
      {
        algorithm: "HS256",
        issuer: ISSUER,
        audience: AUDIENCE,
      }
    );
    await expect(
      verifyIdToken(forged, JWKS_URI, ISSUER, AUDIENCE)
    ).rejects.toThrow(/unsupported algorithm/i);
  });

  it("should reject a token signed with the wrong key", async () => {
    const { privateKey: wrongKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const forged = JWT.sign({ sub: "attacker" }, wrongKey, {
      algorithm: "RS256",
      keyid: KID,
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    await expect(
      verifyIdToken(forged, JWKS_URI, ISSUER, AUDIENCE)
    ).rejects.toThrow(/verification failed/i);
  });

  it("should reject an incorrect issuer", async () => {
    const token = JWT.sign({ sub: "user-123" }, privateKey, {
      algorithm: "RS256",
      keyid: KID,
      issuer: "https://attacker.example.com",
      audience: AUDIENCE,
    });
    await expect(
      verifyIdToken(token, JWKS_URI, ISSUER, AUDIENCE)
    ).rejects.toThrow(/verification failed/i);
  });

  it("should reject an incorrect audience", async () => {
    const token = JWT.sign({ sub: "user-123" }, privateKey, {
      algorithm: "RS256",
      keyid: KID,
      issuer: ISSUER,
      audience: "some-other-client",
    });
    await expect(
      verifyIdToken(token, JWKS_URI, ISSUER, AUDIENCE)
    ).rejects.toThrow(/verification failed/i);
  });

  it("should reject an expired token", async () => {
    const token = JWT.sign({ sub: "user-123" }, privateKey, {
      algorithm: "RS256",
      keyid: KID,
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: "-10m",
    });
    await expect(
      verifyIdToken(token, JWKS_URI, ISSUER, AUDIENCE)
    ).rejects.toThrow(/verification failed/i);
  });

  it("should refresh the JWKS cache on unknown kid", async () => {
    // First fetch: stale key set missing our kid.
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          keys: [{ ...jwk, kid: "old-rotated-key" }],
        }),
      } as unknown as Response)
      // Second fetch after cache bust: fresh key set including our kid.
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          keys: [{ ...jwk, kid: KID }],
        }),
      } as unknown as Response);

    const token = JWT.sign({ sub: "user-123" }, privateKey, {
      algorithm: "RS256",
      keyid: KID,
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    // Use a fresh JWKS URI so the module-level cache doesn't interfere.
    const freshUri = JWKS_URI + "?v=rotation-test";
    const payload = await verifyIdToken(token, freshUri, ISSUER, AUDIENCE);
    expect(payload.sub).toEqual("user-123");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("should reject when JWKS endpoint is unreachable", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    } as unknown as Response);
    const token = JWT.sign({ sub: "user-123" }, privateKey, {
      algorithm: "RS256",
      keyid: "fresh-kid",
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    await expect(
      verifyIdToken(token, JWKS_URI + "?v=unreachable", ISSUER, AUDIENCE)
    ).rejects.toThrow(/Failed to fetch JWKS/);
  });

  it("should reject a malformed token", async () => {
    await expect(
      verifyIdToken("not.a.jwt", JWKS_URI, ISSUER, AUDIENCE)
    ).rejects.toThrow();
  });
});
