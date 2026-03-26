import type { Context } from "koa";
import { getOAuthStateCookieName } from "@shared/utils/oauthState";
import { setOAuthStateCookie, validateOAuthStateCookie } from "./oauthState";

describe("oauthState", () => {
  function buildContext(): Context {
    const cookieStore = new Map<string, string>();

    return {
      request: {
        hostname: "app.example.com",
      },
      cookies: {
        get: (name: string) => cookieStore.get(name),
        set: (name: string, value: string) => {
          if (value) {
            cookieStore.set(name, value);
            return;
          }

          cookieStore.delete(name);
        },
      },
    } as Context;
  }

  it("should validate and clear a matching state cookie", () => {
    const ctx = buildContext();

    setOAuthStateCookie(ctx, "github", "team-id");

    expect(validateOAuthStateCookie(ctx, "github", "team-id")).toBe(true);
    expect(ctx.cookies.get(getOAuthStateCookieName("github"))).toBeUndefined();
  });

  it("should reject a mismatched state cookie", () => {
    const ctx = buildContext();

    setOAuthStateCookie(ctx, "github", "team-id");

    expect(validateOAuthStateCookie(ctx, "github", "other-team")).toBe(false);
  });
});
