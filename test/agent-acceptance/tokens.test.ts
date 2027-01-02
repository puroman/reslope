import { expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { insertOauthTokens } from "@/lib/db-accounts";
import { member, open, origin } from "../remote-mcp/session";

/** A connection whose token a person gave the power `sign-ins` for a day. */
async function manager(name?: string) {
  const person = await member(name), end = Date.now() + 86_400_000;
  await rbacQuery("UPDATE publish_tokens SET scopes='sign-ins', expires_at=$1 WHERE id=$2", [end, person.id]);
  return { ...person, end };
}

async function connectApp(userId: string, grantId: string) {
  const now = Date.now(), until = now + 3_600_000;
  await insertOauthTokens([{
    id: "refresh-" + grantId, kind: "refresh", grantId, userId, clientId: "https://notes.example.org/app.json", clientName: "Notes", scope: "artifacts:read",
    resource: origin + "/mcp", grantCreatedAt: now, createdAt: now, expiresAt: until, absoluteExpiresAt: until, lastUsedAt: null, revokedAt: null,
  }]);
}

it("creates a token for another program, finds it in the list and ends it", async () => {
  const owner = await manager("owner");
  const made = await owner.ok("token_create", { name: "Reader", access: "read" });
  expect(made).toMatchObject({ access: "read", expiresAt: owner.end });
  const { tokens } = await owner.ok("tokens");
  expect(tokens).toContainEqual(expect.objectContaining({ id: made.id, name: "Reader", access: "read", scopes: [], expiresAt: owner.end }));
  expect(JSON.stringify(tokens)).not.toContain(made.token);

  const program = await open(made.token);
  expect((await program.ok("connection")).user.id).toBe(owner.userId);
  for (const [tool, args] of [["publish", { title: "No", html: "<h1>No</h1>", share: false }], ["token_create", { name: "Another" }]] as const) {
    await expect(program.invoke(tool, args), tool).rejects.toThrow("insufficient_scope");
  }

  expect(await owner.ok("token_revoke", { id: made.id })).toEqual({ ok: true });
  await expect(program.invoke("connection")).rejects.toThrow();
  expect((await owner.ok("tokens")).tokens.map((token: { id: string }) => token.id)).toEqual([owner.id]);
});

it("signs out the connection's own token and leaves the others", async () => {
  const owner = await manager("owner");
  const made = await owner.ok("token_create", { name: "Laptop" });
  const laptop = await open(made.token);
  expect(await laptop.ok("sign_out")).toEqual({ ok: true });
  await expect(laptop.invoke("connection")).rejects.toThrow();
  expect((await owner.ok("tokens")).tokens).toHaveLength(1);
});

it("lists connected apps and disconnects one", async () => {
  const owner = await manager("owner");
  await connectApp(owner.userId, "grant-a");
  await connectApp(owner.userId, "grant-b");
  expect((await owner.ok("connected_apps")).connections).toContainEqual(expect.objectContaining({ id: "grant-a", clientName: "Notes", clientHost: "notes.example.org" }));
  expect(await owner.ok("disconnect_app", { id: "grant-a" })).toMatchObject({ ok: true });
  expect((await owner.ok("connected_apps")).connections.map((app: { id: string }) => app.id)).toEqual(["grant-b"]);
});

it("refuses a token without the power, and another person's tokens and apps", async () => {
  const owner = await manager("owner"), ordinary = await member("ordinary"), stranger = await manager("stranger");
  await connectApp(owner.userId, "grant-a");
  for (const [tool, args] of [["tokens", {}], ["token_create", { name: "Robot" }], ["token_revoke", { id: owner.id }], ["connected_apps", {}], ["disconnect_app", { id: "grant-a" }]] as const) {
    expect(await ordinary.refused(tool, args), tool).toMatchObject({ code: "insufficient_scope", scope: "sign-ins" });
  }
  await stranger.refused("token_revoke", { id: owner.id });
  await stranger.refused("disconnect_app", { id: "grant-a" });
  expect((await owner.ok("tokens")).tokens).toHaveLength(1);
  expect((await owner.ok("connected_apps")).connections).toHaveLength(1);
});
