import fetch from "@server/utils/fetch";
import { GitLab } from "./gitlab";

jest.mock("@server/utils/fetch");
const mockFetch = fetch as jest.MockedFunction<typeof fetch>;

// Regression: CWE-598 – credentials in URL. The GitLab OAuth flows now send
// client_secret and refresh_token in the request body, never the query
// string (which is logged by proxies, access logs, and our fetch wrapper).
describe("GitLab", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({
      status: 200,
      json: async () => ({
        access_token: "new-access-token",
        token_type: "Bearer",
        expires_in: 7200,
        refresh_token: "new-refresh-token",
        scope: "api",
        created_at: Math.floor(Date.now() / 1000),
      }),
    } as unknown as Response);
  });

  describe("oauthAccess", () => {
    it("should send client_secret in the request body, not the URL", async () => {
      await GitLab.oauthAccess({
        code: "auth-code-123",
        clientId: "test-client-id",
        clientSecret: "test-client-secret",
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, options] = mockFetch.mock.calls[0];

      // URL must not contain the secret.
      expect(String(url)).not.toContain("test-client-secret");
      expect(String(url)).not.toContain("client_secret");

      // Body must contain the secret.
      const body =
        typeof options!.body === "string"
          ? options!.body
          : JSON.stringify(options!.body);
      expect(body).toContain("test-client-secret");
      expect(options!.method).toEqual("POST");
    });

    it("should not leak the authorization code in the URL", async () => {
      await GitLab.oauthAccess({
        code: "auth-code-abc",
        clientId: "test-client-id",
        clientSecret: "test-client-secret",
      });
      const [url] = mockFetch.mock.calls[0];
      expect(String(url)).not.toContain("auth-code-abc");
    });
  });
});
