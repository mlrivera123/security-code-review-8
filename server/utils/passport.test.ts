import type { Context } from "koa";
import env from "@server/env";
import { buildTeam } from "@server/test/factories";
import { StateStore, parseState } from "./passport";

function buildMockContext(overrides: {
  query?: Record<string, string>;
  hostname?: string;
}): Context {
  const cookies: Record<string, string> = {};
  return {
    query: overrides.query ?? {},
    hostname: overrides.hostname ?? "app.outline.dev",
    cookies: {
      get: (name: string) => cookies[name],
      set: (name: string, value: string) => {
        cookies[name] = value;
      },
    },
  } as unknown as Context;
}

describe("StateStore", () => {
  // Regression: CWE-331 – weak OAuth state entropy. Previously 8 random
  // bytes (~10^19 space) which is guessable with effort; now 16 bytes
  // (128 bits) per RFC 6749 §10.12.
  describe("token entropy", () => {
    it("should generate a 32-char hex state token (16 random bytes)", async () => {
      const store = new StateStore();
      const ctx = buildMockContext({});
      const token = await new Promise<string>((resolve, reject) => {
        void store.store(ctx, (err: Error | null, t: string) =>
          err ? reject(err) : resolve(t)
        );
      });
      expect(token).toMatch(/^[0-9a-f]{32}$/);
    });

    it("should generate unique tokens on successive calls", async () => {
      const store = new StateStore();
      const ctx = buildMockContext({});
      const tokens = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const t = await new Promise<string>((resolve, reject) => {
          void store.store(ctx, (err: Error | null, tok: string) =>
            err ? reject(err) : resolve(tok)
          );
        });
        tokens.add(t);
      }
      expect(tokens.size).toEqual(20);
    });
  });

  // Regression: CWE-601 – OAuth host injection. The ?host= query param is
  // stored in the state cookie and used as a redirect target on auth error.
  // In cloud-hosted mode it must be restricted to a subdomain of the base
  // domain or a registered team custom domain.
  describe("host validation", () => {
    let originalCloud: boolean;

    beforeEach(() => {
      originalCloud = env.isCloudHosted;
    });

    afterEach(() => {
      Object.defineProperty(env, "isCloudHosted", {
        get: () => originalCloud,
        configurable: true,
      });
    });

    it("should reject an arbitrary external host in cloud-hosted mode", async () => {
      Object.defineProperty(env, "isCloudHosted", {
        get: () => true,
        configurable: true,
      });
      const store = new StateStore();
      const ctx = buildMockContext({
        query: { host: "evil.example.com" },
        hostname: "app.outline.dev",
      });
      let storedState = "";
      ctx.cookies.set = (_name: string, value: string) => {
        storedState = value;
        return ctx.cookies;
      };
      await new Promise<void>((resolve, reject) => {
        void store.store(ctx, (err: Error | null) =>
          err ? reject(err) : resolve()
        );
      });
      const { host } = parseState(storedState);
      // Must fall back to the request hostname, not the attacker-supplied
      // value, because evil.example.com is neither a subdomain nor a
      // registered custom domain.
      expect(host).not.toEqual("evil.example.com");
    });

    it("should accept a registered team custom domain", async () => {
      Object.defineProperty(env, "isCloudHosted", {
        get: () => true,
        configurable: true,
      });
      const team = await buildTeam({ domain: "docs.acmecorp.test" });
      const store = new StateStore();
      const ctx = buildMockContext({
        query: { host: team.domain! },
        hostname: "app.outline.dev",
      });
      let storedState = "";
      ctx.cookies.set = (_name: string, value: string) => {
        storedState = value;
        return ctx.cookies;
      };
      await new Promise<void>((resolve, reject) => {
        void store.store(ctx, (err: Error | null) =>
          err ? reject(err) : resolve()
        );
      });
      const { host } = parseState(storedState);
      expect(host).toEqual(team.domain);
    });
  });
});

describe("parseState", () => {
  it("should round-trip all components", () => {
    const encoded = [
      "team.example.com",
      "abc123",
      "web",
      "verifier",
      "jwt",
    ].join("|");
    const parsed = parseState(encoded);
    expect(parsed.host).toEqual("team.example.com");
    expect(parsed.token).toEqual("abc123");
    expect(parsed.client).toEqual("web");
    expect(parsed.codeVerifier).toEqual("verifier");
    expect(parsed.accessToken).toEqual("jwt");
  });

  it("should return undefined for empty optional components", () => {
    const parsed = parseState("host|token|web||");
    expect(parsed.codeVerifier).toBeUndefined();
    expect(parsed.accessToken).toBeUndefined();
  });
});
