import env from "@server/env";
import { opensearchResponse } from "./opensearch";

// Regression: CWE-91 – unescaped XML interpolation. APP_NAME and baseUrl
// are now passed through lodash/escape before being embedded in the
// OpenSearch description.
describe("opensearchResponse", () => {
  let originalAppName: string;

  beforeEach(() => {
    originalAppName = env.APP_NAME;
  });

  afterEach(() => {
    env.APP_NAME = originalAppName;
  });

  it("should produce well-formed XML for plain values", () => {
    env.APP_NAME = "Outline";
    const xml = opensearchResponse("https://example.com");
    expect(xml).toContain("<ShortName>Outline</ShortName>");
    expect(xml).toContain("https://example.com/search");
  });

  it("should escape XML special characters in APP_NAME", () => {
    env.APP_NAME = `Acme & Co <script>alert("xss")</script>`;
    const xml = opensearchResponse("https://example.com");
    // Raw special characters must not appear between the tags.
    expect(xml).not.toContain("<script>");
    expect(xml).not.toContain("Acme & Co <");
    // Escaped equivalents must.
    expect(xml).toContain("Acme &amp; Co &lt;script&gt;");
  });

  it("should escape XML special characters in baseUrl", () => {
    const xml = opensearchResponse(
      `https://example.com/"><inject xmlns:evil="x`
    );
    expect(xml).not.toContain(`"><inject`);
    expect(xml).toContain("&quot;&gt;&lt;inject");
  });

  it("should not break template attribute quoting", () => {
    const xml = opensearchResponse(`https://a.com" onerror="alert(1)`);
    // The closing quote of the template attribute must not be reachable
    // from user input.
    expect(xml).not.toMatch(/template="https:\/\/a\.com" onerror=/);
  });
});
