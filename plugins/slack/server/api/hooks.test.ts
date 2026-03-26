import crypto from "node:crypto";
import { randomString } from "@shared/random";
import { IntegrationService } from "@shared/types";
import { IntegrationAuthentication, SearchQuery } from "@server/models";
import {
  buildCollection,
  buildDocument,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import env from "../env";
import * as Slack from "../slack";

jest.mock("../slack", () => ({
  post: jest.fn(),
}));

const server = getTestServer();

describe("#hooks.unfurl", () => {
  it("should return documents with matching SSO user", async () => {
    const user = await buildUser();
    const document = await buildDocument({
      userId: user.id,
      teamId: user.teamId,
    });

    await IntegrationAuthentication.create({
      service: IntegrationService.Slack,
      userId: user.id,
      teamId: user.teamId,
      token: randomString(32),
    });

    const res = await server.post("/api/hooks.unfurl", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        team_id: `T${randomString(8)}`,
        api_app_id: `A${randomString(8)}`,
        event: {
          type: "link_shared",
          channel: `C${randomString(8)}`,
          user: user.authentications[0].providerId,
          message_ts: randomString(12),
          links: [
            {
              domain: "getoutline.com",
              url: document.url,
            },
          ],
        },
      },
    });
    expect(res.status).toEqual(200);
    expect(Slack.post).toHaveBeenCalled();
  });
});

describe("#hooks.slack", () => {
  it("should return no matches", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "dsfkndfskndsfkn",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.attachments).toEqual(undefined);
  });

  it("should return search results with summary if query is in title", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const document = await buildDocument({
      title: "This title contains a search term",
      userId: user.id,
      teamId: user.teamId,
    });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "contains",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.attachments.length).toEqual(1);
    expect(body.attachments[0].title).toEqual(document.title);
    expect(body.attachments[0].text).toEqual(document.getSummary());
  });

  it("should return search results if query is regex-like", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    await buildDocument({
      title: "This title contains a search term",
      userId: user.id,
      teamId: user.teamId,
    });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "*contains",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.attachments.length).toEqual(1);
  });

  it("should return search results with snippet if query is in text", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const document = await buildDocument({
      text: "This title contains a search term",
      userId: user.id,
      teamId: user.teamId,
    });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "contains",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.attachments.length).toEqual(1);
    expect(body.attachments[0].title).toEqual(document.title);
    expect(body.attachments[0].text).toContain(
      "This title *contains* a search"
    );
  });

  it("should save search term, hits and source", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "contains",
      },
    });

    const searchQuery = await SearchQuery.findAll({
      where: {
        teamId: team.id,
        query: "contains",
      },
    });
    expect(searchQuery.length).toBe(1);
    expect(searchQuery[0].results).toBe(0);
    expect(searchQuery[0].source).toBe("slack");
  });

  it("should respond with help content for help keyword", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "help",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.text.includes("How to use")).toEqual(true);
  });

  it("should respond with help content for no keyword", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.text.includes("How to use")).toEqual(true);
  });

  it("should return message for unknown user", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    // unpublished document will not be returned
    await buildDocument({
      text: "This title contains a search term",
      userId: user.id,
      teamId: user.teamId,
      publishedAt: null,
    });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: "unknown-slack-user-id",
        team_id: team.authenticationProviders[0].providerId,
        text: "contains",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);

    expect(body.response_type).toEqual("ephemeral");
    expect(body.blocks.length).toEqual(1);
    expect(body.blocks[0].text.text).toContain(
      "It looks like you haven’t linked your Outline account to Slack yet"
    );
  });

  it("should error if incorrect verification token", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: "wrong-verification-token",
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "Welcome",
      },
    });
    expect(res.status).toEqual(401);
  });
});

describe("#hooks.interactive", () => {
  it("should respond with replacement message", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const document = await buildDocument({
      title: "This title contains a search term",
      userId: user.id,
      teamId: user.teamId,
    });
    const payload = JSON.stringify({
      type: "message_action",
      token: env.SLACK_VERIFICATION_TOKEN,
      user: {
        id: user.authentications[0].providerId,
      },
      team: {
        id: team.authenticationProviders[0].providerId,
      },
      callback_id: document.id,
    });
    const res = await server.post("/api/hooks.interactive", {
      body: {
        payload,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.response_type).toEqual("in_channel");
    expect(body.attachments.length).toEqual(1);
    expect(body.attachments[0].title).toEqual(document.title);
  });

  it("should respond with ephemeral link-account prompt if unknown user", async () => {
    // Regression: CWE-639 – before the IDOR fix this endpoint returned the
    // document summary even when the Slack user could not be resolved to an
    // Outline user. Now it returns an ephemeral "link your account" prompt.
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const document = await buildDocument({
      title: "This title contains a search term",
      userId: user.id,
      teamId: user.teamId,
    });
    const payload = JSON.stringify({
      type: "message_action",
      token: env.SLACK_VERIFICATION_TOKEN,
      user: {
        id: "unknown-slack-user-id",
      },
      team: {
        id: team.authenticationProviders[0].providerId,
      },
      callback_id: document.id,
    });
    const res = await server.post("/api/hooks.interactive", {
      body: {
        payload,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.response_type).toEqual("ephemeral");
    expect(body.replace_original).toEqual(false);
    // Document content must not leak to an unlinked user.
    expect(JSON.stringify(body)).not.toContain(document.title);
  });

  it("should error if incorrect verification token", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const payload = JSON.stringify({
      type: "message_action",
      token: "wrong-verification-token",
      user: {
        id: user.authentications[0].providerId,
        name: user.name,
      },
      team: {
        id: team.authenticationProviders[0].providerId,
      },
      callback_id: "doesnt-matter",
    });
    const res = await server.post("/api/hooks.interactive", {
      body: {
        payload,
      },
    });
    expect(res.status).toEqual(401);
  });

  // Regression: CWE-639 – cross-tenant document access. A linked Slack user
  // must only be able to retrieve documents from their own team.
  it("should reject access to another team's document", async () => {
    const teamA = await buildTeam();
    const userA = await buildUser({ teamId: teamA.id });

    const teamB = await buildTeam();
    const userB = await buildUser({ teamId: teamB.id });
    const victimDoc = await buildDocument({
      title: "CONFIDENTIAL",
      userId: userB.id,
      teamId: teamB.id,
    });

    const payload = JSON.stringify({
      type: "message_action",
      token: env.SLACK_VERIFICATION_TOKEN,
      user: { id: userA.authentications[0].providerId },
      team: { id: teamA.authenticationProviders[0].providerId },
      callback_id: victimDoc.id,
    });
    const res = await server.post("/api/hooks.interactive", {
      body: { payload },
    });
    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(JSON.stringify(body)).not.toContain("CONFIDENTIAL");
  });

  it("should reject access to a private collection the user cannot read", async () => {
    const team = await buildTeam();
    const owner = await buildUser({ teamId: team.id });
    const privateCollection = await buildCollection({
      teamId: team.id,
      userId: owner.id,
      permission: null,
    });
    const privateDoc = await buildDocument({
      collectionId: privateCollection.id,
      userId: owner.id,
      teamId: team.id,
      title: "PRIVATE-DOC",
    });

    const outsider = await buildUser({ teamId: team.id });
    const payload = JSON.stringify({
      type: "message_action",
      token: env.SLACK_VERIFICATION_TOKEN,
      user: { id: outsider.authentications[0].providerId },
      team: { id: team.authenticationProviders[0].providerId },
      callback_id: privateDoc.id,
    });
    const res = await server.post("/api/hooks.interactive", {
      body: { payload },
    });
    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(JSON.stringify(body)).not.toContain("PRIVATE-DOC");
  });
});

// Regression: Architectural – Slack HMAC request signing. The new
// SLACK_SIGNING_SECRET takes precedence over the legacy verification token
// and enforces a 5-minute replay window.
describe("#hooks.slack signature verification", () => {
  const signingSecret = "test-signing-secret-" + randomString(16);
  let originalSecret: string | undefined;

  beforeEach(() => {
    originalSecret = env.SLACK_SIGNING_SECRET;
    env.SLACK_SIGNING_SECRET = signingSecret;
  });

  afterEach(() => {
    env.SLACK_SIGNING_SECRET = originalSecret;
  });

  function signRequest(rawBody: string, timestamp: number) {
    const basestring = `v0:${timestamp}:${rawBody}`;
    return (
      "v0=" +
      crypto
        .createHmac("sha256", signingSecret)
        .update(basestring)
        .digest("hex")
    );
  }

  it("should accept a correctly-signed request", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const ts = Math.floor(Date.now() / 1000);
    const params = new URLSearchParams({
      token: "ignored-when-signing-secret-set",
      user_id: user.authentications[0].providerId,
      team_id: team.authenticationProviders[0].providerId,
      text: "search",
    });
    const rawBody = params.toString();
    const signature = signRequest(rawBody, ts);

    const res = await server.post("/api/hooks.slack", {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Slack-Signature": signature,
        "X-Slack-Request-Timestamp": String(ts),
      },
      body: rawBody,
    });
    expect(res.status).toEqual(200);
  });

  it("should reject a request with an invalid signature", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const ts = Math.floor(Date.now() / 1000);
    const params = new URLSearchParams({
      token: env.SLACK_VERIFICATION_TOKEN!,
      user_id: user.authentications[0].providerId,
      team_id: team.authenticationProviders[0].providerId,
      text: "search",
    });
    const rawBody = params.toString();

    const res = await server.post("/api/hooks.slack", {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Slack-Signature": "v0=" + "0".repeat(64),
        "X-Slack-Request-Timestamp": String(ts),
      },
      body: rawBody,
    });
    expect(res.status).toEqual(401);
  });

  it("should reject a stale timestamp (replay protection)", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    // Timestamp older than 5 minutes.
    const staleTs = Math.floor(Date.now() / 1000) - 600;
    const params = new URLSearchParams({
      token: env.SLACK_VERIFICATION_TOKEN!,
      user_id: user.authentications[0].providerId,
      team_id: team.authenticationProviders[0].providerId,
      text: "search",
    });
    const rawBody = params.toString();
    const signature = signRequest(rawBody, staleTs);

    const res = await server.post("/api/hooks.slack", {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Slack-Signature": signature,
        "X-Slack-Request-Timestamp": String(staleTs),
      },
      body: rawBody,
    });
    expect(res.status).toEqual(401);
  });

  it("should reject when signature headers are missing", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    // With SLACK_SIGNING_SECRET configured, the legacy token alone must
    // not be accepted.
    const res = await server.post("/api/hooks.slack", {
      body: {
        token: env.SLACK_VERIFICATION_TOKEN,
        user_id: user.authentications[0].providerId,
        team_id: team.authenticationProviders[0].providerId,
        text: "search",
      },
    });
    expect(res.status).toEqual(401);
  });
});
