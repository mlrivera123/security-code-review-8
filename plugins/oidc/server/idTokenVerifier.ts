import crypto from "node:crypto";
import JWT from "jsonwebtoken";
import { AuthenticationError } from "@server/errors";
import Logger from "@server/logging/Logger";
import fetch from "@server/utils/fetch";

interface Jwk {
  kty: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
}

interface JwksResponse {
  keys: Jwk[];
}

interface CachedJwks {
  keys: Jwk[];
  fetchedAt: number;
}

// Cache JWKS per endpoint to avoid hitting the IdP on every login.
const jwksCache = new Map<string, CachedJwks>();
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;

// Only asymmetric algorithms are acceptable for id_token signatures.
// Explicitly exclude HS* (symmetric) and "none" to prevent algorithm
// confusion attacks where an attacker signs with the public key.
const ALLOWED_ALGORITHMS: JWT.Algorithm[] = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
];

/**
 * Fetches and caches the JSON Web Key Set from the given endpoint.
 *
 * @param jwksUri the IdP's JWKS endpoint URL.
 * @returns the list of public keys.
 */
async function fetchJwks(jwksUri: string): Promise<Jwk[]> {
  const cached = jwksCache.get(jwksUri);
  if (cached && Date.now() - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }

  const response = await fetch(jwksUri, {
    method: "GET",
    headers: { Accept: "application/json" },
    timeout: 10000,
    allowPrivateIPAddress: true,
  });

  if (!response.ok) {
    throw AuthenticationError(
      `Failed to fetch JWKS from ${jwksUri}: ${response.status}`
    );
  }

  const body = (await response.json()) as JwksResponse;
  if (!Array.isArray(body.keys)) {
    throw AuthenticationError("JWKS response did not contain a keys array");
  }

  jwksCache.set(jwksUri, { keys: body.keys, fetchedAt: Date.now() });
  return body.keys;
}

/**
 * Converts a JWK public key into a Node crypto KeyObject suitable for
 * signature verification. Supports RSA and EC key types.
 *
 * @param jwk the JSON Web Key.
 * @returns a public KeyObject.
 */
function jwkToKeyObject(jwk: Jwk): crypto.KeyObject {
  if (jwk.kty === "RSA") {
    if (!jwk.n || !jwk.e) {
      throw AuthenticationError("RSA JWK missing modulus or exponent");
    }
    return crypto.createPublicKey({
      key: { kty: "RSA", n: jwk.n, e: jwk.e },
      format: "jwk",
    });
  }
  if (jwk.kty === "EC") {
    if (!jwk.crv || !jwk.x || !jwk.y) {
      throw AuthenticationError("EC JWK missing curve or coordinates");
    }
    return crypto.createPublicKey({
      key: { kty: "EC", crv: jwk.crv, x: jwk.x, y: jwk.y },
      format: "jwk",
    });
  }
  throw AuthenticationError(`Unsupported JWK key type: ${jwk.kty}`);
}

/**
 * Cryptographically verifies an OIDC id_token against the IdP's published
 * JWKS and returns its claims. Validates signature, issuer, audience and
 * expiry. Rejects symmetric algorithms and `alg: none`.
 *
 * @param idToken the raw id_token string.
 * @param jwksUri the IdP's JWKS endpoint.
 * @param issuer the expected `iss` claim.
 * @param audience the expected `aud` claim (our OIDC client ID).
 * @returns the verified token payload.
 * @throws AuthenticationError when verification fails.
 */
export async function verifyIdToken(
  idToken: string,
  jwksUri: string,
  issuer: string,
  audience: string
): Promise<JWT.JwtPayload> {
  const decoded = JWT.decode(idToken, { complete: true });
  if (!decoded || typeof decoded === "string" || !decoded.header) {
    throw AuthenticationError("id_token is malformed");
  }

  const { kid, alg } = decoded.header;
  if (!alg || !ALLOWED_ALGORITHMS.includes(alg as JWT.Algorithm)) {
    throw AuthenticationError(
      `id_token uses unsupported algorithm: ${alg ?? "none"}`
    );
  }

  let keys = await fetchJwks(jwksUri);
  let jwk = keys.find((k) => (kid ? k.kid === kid : true));

  // If the kid isn't in the cached set the IdP may have rotated keys –
  // bust the cache once and retry.
  if (!jwk && kid) {
    jwksCache.delete(jwksUri);
    keys = await fetchJwks(jwksUri);
    jwk = keys.find((k) => k.kid === kid);
  }

  if (!jwk) {
    throw AuthenticationError(
      `No matching JWK found for kid=${kid ?? "(none)"}`
    );
  }

  const publicKey = jwkToKeyObject(jwk);

  try {
    const payload = JWT.verify(idToken, publicKey, {
      algorithms: ALLOWED_ALGORITHMS,
      issuer,
      audience,
    });
    if (typeof payload === "string") {
      throw AuthenticationError("id_token payload is not an object");
    }
    return payload;
  } catch (err) {
    Logger.warn("id_token verification failed", { error: String(err) });
    throw AuthenticationError(`id_token verification failed: ${err.message}`);
  }
}
