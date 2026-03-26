import { HttpsProxyAgent } from "https-proxy-agent";
import type { Request } from "koa";
import type OAuth2Strategy from "passport-oauth2";
import { Strategy } from "passport-oauth2";

// Explicit allowlist of query parameters that may be forwarded to the IdP's
// authorization endpoint. Spreading the entire request query would allow an
// attacker to inject arbitrary OAuth/OIDC parameters (prompt, max_age,
// acr_values, resource, etc.) into the authorization request.
const ALLOWED_PASSTHROUGH_PARAMS = ["login_hint"] as const;

interface OIDCAuthOptions {
  passthroughParams?: Record<string, string>;
  [key: string]: unknown;
}

export class OIDCStrategy extends Strategy {
  constructor(
    options: OAuth2Strategy.StrategyOptionsWithRequest,
    verify: OAuth2Strategy.VerifyFunctionWithRequest
  ) {
    super(options, verify);

    if (process.env.https_proxy) {
      const httpsProxyAgent = new HttpsProxyAgent(process.env.https_proxy);
      this._oauth2.setAgent(httpsProxyAgent);
    }
  }

  authenticate(req: Request, options: OIDCAuthOptions) {
    const passthroughParams: Record<string, string> = {};
    for (const key of ALLOWED_PASSTHROUGH_PARAMS) {
      const value = req.query?.[key];
      if (typeof value === "string") {
        passthroughParams[key] = value;
      }
    }
    options.passthroughParams = passthroughParams;
    super.authenticate(req, options);
  }

  authorizationParams(options: OIDCAuthOptions) {
    return {
      ...options.passthroughParams,
      ...super.authorizationParams?.(options),
    };
  }
}
