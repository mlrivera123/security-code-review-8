import { buildUser } from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

describe("#github.callback", () => {
  it("should reject callback requests without a matching OAuth state cookie", async () => {
    const user = await buildUser();
    const state = `${user.teamId}:nonce`;

    const res = await server.get(
      `/api/github.callback?state=${encodeURIComponent(
        state
      )}&code=123&installation_id=1&setup_action=install&token=${user.getJwtToken()}`,
      {
        redirect: "manual",
      }
    );

    expect(res.status).toEqual(302);
    expect(res.headers.get("location")).toContain("error=unauthenticated");
  });
});
