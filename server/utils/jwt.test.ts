import JWT from "jsonwebtoken";
import { buildUser } from "@server/test/factories";
import { getUserForJWT, getDetailsForEmailUpdateToken } from "./jwt";

// Regression: CWE-347 – JWT algorithm confusion. Before the fix,
// JWT.verify() did not pin `algorithms`, allowing an attacker to change
// the header to `alg: none` or a different algorithm and bypass signature
// verification. All verify() calls now hardcode { algorithms: ["HS256"] }.
describe("getUserForJWT", () => {
  it("should accept a valid HS256 session token", async () => {
    const user = await buildUser();
    const token = user.getJwtToken();
    const { user: resolved } = await getUserForJWT(token);
    expect(resolved.id).toEqual(user.id);
  });

  it("should reject a token with alg=none", async () => {
    const user = await buildUser();
    // Forge an unsigned token with the correct payload shape. If the
    // algorithm allowlist were derived from the token header this would
    // be accepted.
    const forged = JWT.sign(
      { id: user.id, type: "session" },
      // @ts-expect-error – jsonwebtoken accepts null for alg:none
      null,
      { algorithm: "none" }
    );
    await expect(getUserForJWT(forged)).rejects.toThrow("Invalid token");
  });

  it("should reject a token signed with the wrong secret", async () => {
    const user = await buildUser();
    const forged = JWT.sign(
      { id: user.id, type: "session" },
      "attacker-controlled-secret",
      { algorithm: "HS256" }
    );
    await expect(getUserForJWT(forged)).rejects.toThrow("Invalid token");
  });

  it("should reject a token signed with a non-HS256 HMAC algorithm", async () => {
    const user = await buildUser();
    // Even with the correct secret, HS384/HS512 must be rejected because
    // the server only ever issues HS256.
    const forged = JWT.sign({ id: user.id, type: "session" }, user.jwtSecret, {
      algorithm: "HS384",
    });
    await expect(getUserForJWT(forged)).rejects.toThrow("Invalid token");
  });

  it("should reject a token with a disallowed type", async () => {
    const user = await buildUser();
    const bad = JWT.sign(
      { id: user.id, type: "email-signin" },
      user.jwtSecret,
      { algorithm: "HS256" }
    );
    await expect(getUserForJWT(bad)).rejects.toThrow("Invalid token");
  });

  it("should reject an expired token", async () => {
    const user = await buildUser();
    const expired = JWT.sign(
      {
        id: user.id,
        type: "session",
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      },
      user.jwtSecret,
      { algorithm: "HS256" }
    );
    await expect(getUserForJWT(expired)).rejects.toThrow("Expired token");
  });
});

describe("getDetailsForEmailUpdateToken", () => {
  it("should accept a valid HS256 email-update token", async () => {
    const user = await buildUser();
    const token = user.getEmailUpdateToken("new@example.com");
    const { user: resolved, email } =
      await getDetailsForEmailUpdateToken(token);
    expect(resolved.id).toEqual(user.id);
    expect(email).toEqual("new@example.com");
  });

  it("should reject an alg=none email-update token", async () => {
    const user = await buildUser();
    const forged = JWT.sign(
      {
        id: user.id,
        type: "email-update",
        email: "attacker@evil.com",
        createdAt: new Date().toISOString(),
      },
      // @ts-expect-error – jsonwebtoken accepts null for alg:none
      null,
      { algorithm: "none" }
    );
    await expect(getDetailsForEmailUpdateToken(forged)).rejects.toThrow(
      "Invalid token"
    );
  });
});
