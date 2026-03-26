import { buildUser } from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

describe("#linear.callback", () => {
  it("should reject callback requests without a matching OAuth state cookie", async () => {
    const user = await buildUser();
    const state = JSON.stringify({ teamId: user.teamId, nonce: "nonce" });

    const res = await server.get(
      `/api/linear.callback?state=${encodeURIComponent(state)}&code=123&token=${user.getJwtToken()}`,
      {
        redirect: "manual",
      }
    );

    expect(res.status).toEqual(302);
    expect(res.headers.get("location")).toContain("error=unauthenticated");
  });
});
