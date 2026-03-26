import { addMinutes, subMinutes } from "date-fns";
import type { Context } from "koa";
import { getCookieDomain } from "@shared/utils/domains";
import { getOAuthStateCookieName } from "@shared/utils/oauthState";
import env from "@server/env";
import { safeEqual } from "./crypto";

/**
 * Persists an OAuth state value in a short-lived cookie for callback validation.
 *
 * @param ctx The request context.
 * @param provider The provider identifier.
 * @param state The state value to persist.
 */
export function setOAuthStateCookie(
  ctx: Context,
  provider: string,
  state: string
): void {
  ctx.cookies.set(getOAuthStateCookieName(provider), state, {
    sameSite: "lax",
    expires: addMinutes(new Date(), 10),
    domain: getCookieDomain(ctx.request.hostname, env.isCloudHosted),
  });
}

/**
 * Clears a stored OAuth state cookie.
 *
 * @param ctx The request context.
 * @param provider The provider identifier.
 */
export function clearOAuthStateCookie(ctx: Context, provider: string): void {
  ctx.cookies.set(getOAuthStateCookieName(provider), "", {
    sameSite: "lax",
    expires: subMinutes(new Date(), 1),
    domain: getCookieDomain(ctx.request.hostname, env.isCloudHosted),
  });
}

/**
 * Validates a callback state value against the stored cookie and clears it.
 *
 * @param ctx The request context.
 * @param provider The provider identifier.
 * @param state The callback state value.
 * @returns Whether the callback state matches the stored value.
 */
export function validateOAuthStateCookie(
  ctx: Context,
  provider: string,
  state: string
): boolean {
  const cookieValue = ctx.cookies.get(getOAuthStateCookieName(provider));
  clearOAuthStateCookie(ctx, provider);
  return safeEqual(cookieValue, state);
}
