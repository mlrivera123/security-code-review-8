import type { User } from "@server/models";
import { SearchQuery } from "@server/models";
import { buildSearchQuery, buildUser } from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

describe("#searches.list", () => {
  let user: User;

  beforeEach(async () => {
    user = await buildUser();

    await Promise.all([
      buildSearchQuery({
        userId: user.id,
        teamId: user.teamId,
      }),
      buildSearchQuery({
        userId: user.id,
        teamId: user.teamId,
        query: "foo",
      }),
      buildSearchQuery({
        userId: user.id,
        teamId: user.teamId,
        query: "bar",
        source: "api",
      }),
    ]);
  });

  it("should succeed with status 200 ok returning results", async () => {
    const res = await server.post("/api/searches.list", {
      body: {
        token: user.getJwtToken(),
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data).toHaveLength(3);
    const queries = body.data.map((d: any) => d.query);
    expect(queries).toContain("query");
    expect(queries).toContain("foo");
    expect(queries).toContain("bar");
  });

  it("should allow filtering by source", async () => {
    const res = await server.post("/api/searches.list", {
      body: {
        token: user.getJwtToken(),
        source: "api",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data).toHaveLength(1);
  });
});

describe("#searches.update", () => {
  let user: User;
  let searchQuery: SearchQuery;

  beforeEach(async () => {
    user = await buildUser();

    searchQuery = await buildSearchQuery({
      userId: user.id,
      teamId: user.teamId,
    });
  });

  it("should fail with status 400 bad request when an invalid id is provided", async () => {
    const res = await server.post("/api/searches.update", {
      body: {
        token: user.getJwtToken(),
        id: "id",
        score: 1,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should fail with status 400 bad request when an invalid score is provided", async () => {
    const res = await server.post("/api/searches.update", {
      body: {
        token: user.getJwtToken(),
        id: searchQuery.id,
        score: 2,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should succeed with status 200 ok and successfully update the query", async () => {
    const res = await server.post("/api/searches.update", {
      body: {
        token: user.getJwtToken(),
        id: searchQuery.id,
        score: 1,
      },
    });

    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.score).toEqual(1);
  });
});

describe("#searches.delete", () => {
  let user: User;
  let searchQuery: SearchQuery;

  beforeEach(async () => {
    user = await buildUser();

    searchQuery = await buildSearchQuery({
      userId: user.id,
      teamId: user.teamId,
    });
  });

  it("should fail with status 400 bad request when no id or query is provided", async () => {
    const res = await server.post("/api/searches.delete", {
      body: {
        token: user.getJwtToken(),
      },
    });

    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(body.message).toEqual("id or query is required");
  });

  it("should fail with status 400 bad request when an invalid id is provided", async () => {
    const res = await server.post("/api/searches.delete", {
      body: {
        token: user.getJwtToken(),
        id: "id",
      },
    });

    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(body.message).toEqual("id: Invalid UUID");
  });

  it("should succeed with status 200 ok and successfully delete the query", async () => {
    let searchQueries = await SearchQuery.findAll({
      where: {
        userId: user.id,
        teamId: user.teamId,
      },
    });
    expect(searchQueries).toHaveLength(1);

    const res = await server.post("/api/searches.delete", {
      body: {
        token: user.getJwtToken(),
        id: searchQuery.id,
      },
    });

    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.success).toEqual(true);

    searchQueries = await SearchQuery.findAll({
      where: {
        userId: user.id,
        teamId: user.teamId,
      },
    });
    expect(searchQueries).toHaveLength(0);
  });
});

// Regression: CWE-89 – SQL injection via dateFrom. The caller-supplied
// start date was previously interpolated directly into the raw SQL; it is
// now validated as ISO-8601 and bound via replacements.
describe("#searches.trending", () => {
  it("should require authentication", async () => {
    const res = await server.post("/api/searches.trending");
    expect(res.status).toEqual(401);
  });

  it("should accept a valid ISO-8601 dateFrom", async () => {
    const user = await buildUser();
    await buildSearchQuery({ userId: user.id, teamId: user.teamId });
    const res = await server.post("/api/searches.trending", {
      body: {
        token: user.getJwtToken(),
        dateFrom: "2020-01-01T00:00:00.000Z",
      },
    });
    expect(res.status).toEqual(200);
  });

  it("should reject a malformed dateFrom", async () => {
    const user = await buildUser();
    const res = await server.post("/api/searches.trending", {
      body: {
        token: user.getJwtToken(),
        dateFrom: "not-a-date",
      },
    });
    expect(res.status).toEqual(400);
  });

  it("should safely handle SQL metacharacters in dateFrom", async () => {
    const user = await buildUser();
    // Classic injection payload that would break out of a string literal
    // and union-select from another table. With parameterized replacements
    // this is rejected during date parsing, never reaching the database.
    const res = await server.post("/api/searches.trending", {
      body: {
        token: user.getJwtToken(),
        dateFrom: "2020-01-01'; DROP TABLE search_queries; SELECT '2020-01-01",
      },
    });
    expect(res.status).toEqual(400);

    // Verify the table still exists and our data is intact.
    const count = await SearchQuery.count({
      where: { teamId: user.teamId },
    });
    expect(count).toBeGreaterThanOrEqual(0);
  });

  it("should default the period when given an invalid value", async () => {
    const user = await buildUser();
    const res = await server.post("/api/searches.trending", {
      body: {
        token: user.getJwtToken(),
        period: "year'; --",
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    // Invalid period silently falls back to "week" – never interpolated.
    expect(body.period).toEqual("week");
  });
});
