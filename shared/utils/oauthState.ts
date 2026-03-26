/**
 * Returns the cookie name used to persist OAuth state for a provider.
 *
 * @param provider The provider identifier.
 * @returns The cookie name.
 */
export function getOAuthStateCookieName(provider: string): string {
  return `oauth-state.${provider}`;
}
