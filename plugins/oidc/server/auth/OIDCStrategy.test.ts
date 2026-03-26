import type { Request } from "koa";
import { Strategy } from "passport-oauth2";
import { OIDCStrategy } from "./OIDCStrategy";

// Regression: CWE-20 – OIDC parameter injection. The entire request query
// was previously forwarded to the IdP's authorization endpoint, allowing an
// attacker to inject prompt, max_age, acr_values etc. Now only an explicit
// allowlist (login_hint) is passed through.
describe("OIDCStrategy", () => {
  function buildStrategy() {
    return new OIDCStrategy(
      {
        authorizationURL: "https://idp.example.com/authorize",
        tokenURL: "https://idp.example.com/token",
        clientID: "test-client",
        clientSecret: "test-secret",
        callbackURL: "https://app.example.com/callback",
        passReqToCallback: true,
      },
      () => undefined
    );
  }

  let superAuthenticate: jest.SpyInstance;

  beforeEach(() => {
    superAuthenticate = jest
      .spyOn(Strategy.prototype, "authenticate")
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    superAuthenticate.mockRestore();
  });

  it("should pass through login_hint", () => {
    const strategy = buildStrategy();
    const req = {
      query: { login_hint: "alice@example.com" },
    } as unknown as Request;

    strategy.authenticate(req, {});

    expect(superAuthenticate).toHaveBeenCalledWith(
      req,
      expect.objectContaining({
        passthroughParams: { login_hint: "alice@example.com" },
      })
    );
  });

  it("should strip non-allowlisted OIDC parameters", () => {
    const strategy = buildStrategy();
    const req = {
      query: {
        login_hint: "alice@example.com",
        prompt: "none",
        max_age: "0",
        acr_values: "urn:mace:incommon:iap:silver",
        redirect_uri: "https://attacker.example.com/callback",
        scope: "openid profile email admin",
        response_type: "token",
      },
    } as unknown as Request;

    strategy.authenticate(req, {});

    const [, capturedOptions] = superAuthenticate.mock.calls[0];
    expect(capturedOptions.passthroughParams).toEqual({
      login_hint: "alice@example.com",
    });
    expect(capturedOptions.passthroughParams).not.toHaveProperty("prompt");
    expect(capturedOptions.passthroughParams).not.toHaveProperty("max_age");
    expect(capturedOptions.passthroughParams).not.toHaveProperty(
      "redirect_uri"
    );
    expect(capturedOptions.passthroughParams).not.toHaveProperty("scope");
  });

  it("should ignore non-string query values", () => {
    const strategy = buildStrategy();
    const req = {
      query: { login_hint: ["array", "value"] },
    } as unknown as Request;

    strategy.authenticate(req, {});

    const [, capturedOptions] = superAuthenticate.mock.calls[0];
    expect(capturedOptions.passthroughParams).toEqual({});
  });

  it("should produce empty passthrough when query is absent", () => {
    const strategy = buildStrategy();
    const req = {} as unknown as Request;

    strategy.authenticate(req, {});

    const [, capturedOptions] = superAuthenticate.mock.calls[0];
    expect(capturedOptions.passthroughParams).toEqual({});
  });

  it("should only include allowlisted params in authorizationParams", () => {
    const strategy = buildStrategy();
    const params = strategy.authorizationParams({
      passthroughParams: { login_hint: "bob@example.com" },
    });
    expect(params.login_hint).toEqual("bob@example.com");
  });
});
