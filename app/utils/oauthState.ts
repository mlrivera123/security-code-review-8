import { setCookie } from "tiny-cookie";
import { getCookieDomain } from "@shared/utils/domains";
import { getOAuthStateCookieName } from "@shared/utils/oauthState";
import isCloudHosted from "./isCloudHosted";

/**
 * Generates a cryptographically strong nonce for OAuth state payloads.
 *
 * @returns A hex-encoded nonce.
 */
export function createOAuthStateNonce(): string {
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  );
}

/**
 * Stores an OAuth state value in a short-lived cookie before redirecting to a provider.
 *
 * @param provider The provider identifier.
 * @param state The OAuth state value.
 */
export function setOAuthStateCookie(provider: string, state: string): void {
  setCookie(getOAuthStateCookieName(provider), state, {
    expires: 1 / 144,
    domain: getCookieDomain(window.location.hostname, isCloudHosted),
  });
}
