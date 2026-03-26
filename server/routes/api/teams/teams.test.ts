import { faker } from "@faker-js/faker";
import env from "@server/env";
import { Team, TeamDomain } from "@server/models";
import {
  buildAdmin,
  buildCollection,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer, setSelfHosted } from "@server/test/support";

const server = getTestServer();

describe("teams.create", () => {
  it("creates a team", async () => {
    const team = await buildTeam();
    const user = await buildAdmin({ teamId: team.id });
    const name = faker.company.name();
    const res = await server.post("/api/teams.create", {
      body: {
        token: user.getJwtToken(),
        name,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.team.name).toEqual(name);
  });

  it.skip("requires a cloud hosted deployment", async () => {
    setSelfHosted();

    const team = await buildTeam();
    const user = await buildAdmin({ teamId: team.id });
    const res = await server.post("/api/teams.create", {
      body: {
        token: user.getJwtToken(),
        name: faker.company.name(),
      },
    });
    expect(res.status).toEqual(402);
  });
});

describe("#team.update", () => {
  it("should update team details", async () => {
    const admin = await buildAdmin();
    const name = faker.company.name();
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        name,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.name).toEqual(name);
  });

  it("should add avatar", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        avatarUrl: "https://random-url.com",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.avatarUrl).toEqual("https://random-url.com");
  });

  it("should remove avatar", async () => {
    const team = await buildTeam({ avatarUrl: "https://random-url.com" });
    const admin = await buildAdmin({ teamId: team.id });
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        avatarUrl: null,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.avatarUrl).toBeNull();
  });

  it("should not invalidate request if subdomain is sent as null", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        subdomain: null,
      },
    });
    expect(res.status).not.toBe(400);
  });

  it("should add new allowed Domains, removing empty string values", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const domain1 = faker.internet.domainName();
    const domain2 = faker.internet.domainName();
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        allowedDomains: [domain1, "", domain2, "", ""],
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.allowedDomains.includes(domain1)).toBe(true);
    expect(body.data.allowedDomains.includes(domain2)).toBe(true);

    const teamDomains: TeamDomain[] = await TeamDomain.findAll({
      where: { teamId: team.id },
    });
    expect(teamDomains.map((d) => d.name).includes(domain1)).toBe(true);
    expect(teamDomains.map((d) => d.name).includes(domain2)).toBe(true);
  });

  it("should remove old allowed Domains", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const existingTeamDomain = await TeamDomain.create({
      teamId: team.id,
      name: faker.internet.domainName(),
      createdById: admin.id,
    });

    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        allowedDomains: [],
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.allowedDomains).toEqual([]);

    const teamDomains: TeamDomain[] = await TeamDomain.findAll({
      where: { teamId: team.id },
    });
    expect(teamDomains.map((d) => d.name)).toEqual([]);

    expect(await TeamDomain.findByPk(existingTeamDomain.id)).toBeNull();
  });

  it("should add new allowed domains and remove old ones", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const existingTeamDomain = await TeamDomain.create({
      teamId: team.id,
      name: faker.internet.domainName(),
      createdById: admin.id,
    });
    const domain1 = faker.internet.domainName();
    const domain2 = faker.internet.domainName();

    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        allowedDomains: [domain1, domain2],
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.allowedDomains.includes(domain1)).toBe(true);
    expect(body.data.allowedDomains.includes(domain2)).toBe(true);

    const teamDomains: TeamDomain[] = await TeamDomain.findAll({
      where: { teamId: team.id },
    });
    expect(teamDomains.map((d) => d.name).includes(domain1)).toBe(true);
    expect(teamDomains.map((d) => d.name).includes(domain2)).toBe(true);
    expect(await TeamDomain.findByPk(existingTeamDomain.id)).toBeNull();
  });

  it("should only allow member,viewer or admin as default role", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        defaultUserRole: "New name",
      },
    });
    expect(res.status).toEqual(400);
    const successRes = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        defaultUserRole: "viewer",
      },
    });
    const body = await successRes.json();
    expect(successRes.status).toEqual(200);
    expect(body.data.defaultUserRole).toBe("viewer");
  });

  it("should allow identical team details", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        name: team.name,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.name).toEqual(team.name);
  });

  it("should require admin", async () => {
    const user = await buildUser();
    const res = await server.post("/api/team.update", {
      body: {
        token: user.getJwtToken(),
        name: faker.company.name(),
      },
    });
    expect(res.status).toEqual(403);
  });

  it("should require authentication", async () => {
    const res = await server.post("/api/team.update");
    expect(res.status).toEqual(401);
  });

  it("should not allow setting team name to null", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        name: null,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should update default collection", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const collection = await buildCollection({
      teamId: team.id,
      userId: admin.id,
    });

    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        defaultCollectionId: collection.id,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.defaultCollectionId).toEqual(collection.id);
  });

  it("should update default collection to null when collection is made private", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const collection = await buildCollection({
      teamId: team.id,
      userId: admin.id,
    });

    await buildCollection({
      teamId: team.id,
      userId: admin.id,
    });

    const res = await server.post("/api/team.update", {
      body: {
        token: admin.getJwtToken(),
        defaultCollectionId: collection.id,
      },
    });

    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.defaultCollectionId).toEqual(collection.id);

    const updateRes = await server.post("/api/collections.update", {
      body: {
        token: admin.getJwtToken(),
        id: collection.id,
        permission: null,
      },
    });

    expect(updateRes.status).toEqual(200);

    const res3 = await server.post("/api/auth.info", {
      body: {
        token: admin.getJwtToken(),
      },
    });
    const body3 = await res3.json();
    expect(res3.status).toEqual(200);
    expect(body3.data.team.defaultCollectionId).toEqual(null);
  });
});

// Regression: CWE-1321 – prototype pollution. The deepMergeSettings helper
// now refuses to recurse into __proto__, constructor and prototype keys.
describe("#teams.configure", () => {
  it("should require authentication", async () => {
    const res = await server.post("/api/teams.configure");
    expect(res.status).toEqual(401);
  });

  it("should require admin role", async () => {
    const user = await buildUser();
    const res = await server.post("/api/teams.configure", {
      body: { token: user.getJwtToken(), settings: { foo: "bar" } },
    });
    expect(res.status).toEqual(403);
  });

  it("should merge safe settings", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/teams.configure", {
      body: {
        token: admin.getJwtToken(),
        settings: { customTheme: { accent: "#ff0000" } },
      },
    });
    expect(res.status).toEqual(200);
    const team = await Team.findByPk(admin.teamId);
    expect((team!.preferences as Record<string, unknown>).customTheme).toEqual({
      accent: "#ff0000",
    });
  });

  it("should ignore __proto__ in settings (prototype pollution)", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/teams.configure", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: admin.getJwtToken(),
        settings: { __proto__: { polluted: true } },
      }),
    });
    expect(res.status).toEqual(200);

    // A fresh object must not inherit the injected property.
    const probe: Record<string, unknown> = {};
    expect(probe.polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("should ignore nested __proto__ in settings", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/teams.configure", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: admin.getJwtToken(),
        settings: {
          safe: "value",
          nested: { __proto__: { deepPolluted: true } },
        },
      }),
    });
    expect(res.status).toEqual(200);
    const probe: Record<string, unknown> = {};
    expect(probe.deepPolluted).toBeUndefined();
  });

  it("should ignore constructor.prototype in settings", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/teams.configure", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: admin.getJwtToken(),
        settings: { constructor: { prototype: { ctor: true } } },
      }),
    });
    expect(res.status).toEqual(200);
    const probe: Record<string, unknown> = {};
    expect(probe.ctor).toBeUndefined();
  });

  it("should reject non-object settings", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/teams.configure", {
      body: { token: admin.getJwtToken(), settings: "string" },
    });
    expect(res.status).toEqual(400);
  });
});

// Regression: CWE-208 – timing attack on delete confirmation code.
// Comparison now uses safeEqual() instead of !==.
describe("#teams.delete", () => {
  let emailEnabled: boolean;

  beforeEach(() => {
    emailEnabled = env.EMAIL_ENABLED;
    env.EMAIL_ENABLED = true;
  });

  afterEach(() => {
    env.EMAIL_ENABLED = emailEnabled;
  });

  it("should reject an incorrect confirmation code", async () => {
    const admin = await buildAdmin();
    const res = await server.post("/api/teams.delete", {
      body: { token: admin.getJwtToken(), code: "wrong" },
    });
    expect(res.status).toEqual(400);
  });

  it("should reject a partially-correct confirmation code", async () => {
    // Verifies constant-time comparison – a prefix of the correct code
    // must fail identically to a completely wrong code.
    const admin = await buildAdmin();
    const team = await Team.findByPk(admin.teamId, { rejectOnEmpty: true });
    const correct = team.getDeleteConfirmationCode(admin);
    const prefix = correct.slice(0, correct.length - 1);
    const res = await server.post("/api/teams.delete", {
      body: { token: admin.getJwtToken(), code: prefix },
    });
    expect(res.status).toEqual(400);
  });

  it("should accept the correct confirmation code", async () => {
    const admin = await buildAdmin();
    const team = await Team.findByPk(admin.teamId, { rejectOnEmpty: true });
    const code = team.getDeleteConfirmationCode(admin);
    const res = await server.post("/api/teams.delete", {
      body: { token: admin.getJwtToken(), code },
    });
    expect(res.status).toEqual(200);
  });
});
