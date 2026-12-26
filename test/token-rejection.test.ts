import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GET as account } from "@/lib/application/identity";
import { POST as publish } from "@/lib/application/site-collection";
import { POST as upload } from "@/lib/application/uploads";
import { insertPublishToken, revokePublishToken } from "@/lib/db-accounts";
import { resolvePublicBase } from "@/lib/publish-skill";
import { createPublishTokenSecret, hashTokenSecret } from "@/lib/publish-token";
import { ReslopeClient } from "../cli/src/client";
import { bearer, draft, home, member, post, separateAccounts } from "./fixtures/agent-account";

separateAccounts();
const identify = (headers?: HeadersInit) => account(new Request(home + "/api/v1/auth/me", { headers }));

it("a visitor can check sign-in status without credentials", async () => {
  const response = await identify();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ user: null });
});

async function issue(secret = createPublishTokenSecret()) {
  const owner = await member();
  const id = hashTokenSecret(secret);
  await insertPublishToken({ id, userId: owner.id, name: "Field recorder", createdAt: Date.now() });
  return { owner, secret, id };
}

it.each([false, true])("a saved personal key identifies its owner (short = %s)", async short => {
  const { owner, secret } = await issue(short ? "ahp_live" : undefined);
  const response = await identify(bearer(secret));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ user: { id: owner.id, email: owner.email } });
});

it("the command line recognizes each token that this server does not accept", async () => {
  const refusal = (token: string) => new ReslopeClient({ baseUrl: home, token, fetch: async (url, init) => account(new Request(url, init)) }).standing().then(({ refused }) => refused);
  const { owner, secret, id } = await issue();
  expect(await refusal(secret)).toBeNull();
  await revokePublishToken(id, owner.id);
  expect(await refusal(secret)).toBe("token_revoked");
  expect(await refusal("ahp_other-server")).toBe("token_unknown");
  expect(await refusal("pasted-by-mistake")).toBe("token_unknown");
});

describe.each([
  { action: "account lookup", send: identify },
  { action: "pasted content", send: (headers: Record<string, string>) => publish(post(home + "/api/v1/artifacts", draft, headers)) },
  { action: "upload reservation", send: (headers: Record<string, string>) => upload(post(home + "/api/v1/uploads", { title: draft.title }, headers)) },
])("$action", ({ send, action }) => {
  it.each(["short", "generated"])("an unfamiliar %s key suggests checking the deployment", async kind => {
    const response = await send(bearer(kind === "short" ? "ahp_other-server" : createPublishTokenSecret()));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "token_unknown", error: expect.stringMatching(/different deployment/) });
  });

  it.each([false, true])("a withdrawn key asks the agent to reconnect (short = %s)", async short => {
    const { owner, secret, id } = await issue(short ? "ahp_retired_" + action.split(" ")[0] : undefined);
    expect(await revokePublishToken(id, owner.id)).toBe(true);
    const response = await send(bearer(secret));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "token_revoked", error: expect.stringContaining("/api/v1/device/start") });
  });
});

describe("published agent instructions", () => {
  const guide = readFileSync("src/content/publish-skill.md", "utf8");
  it("uses the secure deployment address for host-specific verification", () => {
    expect(resolvePublicBase(new Headers({ host: "studio.example.org" }))).toBe("https://studio.example.org");
  });
  it("checks the environment before host-specific credentials and names the verification endpoint", () => {
    expect(guide).toMatch(/RESLOPE_TOKEN[\s\S]*tokens\/\$HOST/);
    expect(guide).toContain('"$BASE/api/v1/auth/me"');
  });
  it.each(["token_revoked", "token_unknown"])("documents recovery for %s", code => {
    expect(guide).toContain(code);
  });
  it("preserves another deployment's credentials", () => {
    expect(guide).toContain("Do NOT delete or overwrite the other server's token");
  });
});
