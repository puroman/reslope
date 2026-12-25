import { beforeEach, expect, it, vi } from "vitest";
import { insertOauthTokens } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { routes } from "../apps/api/src/http/listener";
import { configureLogin, origin, personalToken, publication, request, signIn, workspace, type Credentials } from "./fixtures/administration";
import { expectFields } from "./fixtures/api-contract";

workspace();
beforeEach(configureLogin);

const app = routes("", new AbortController().signal);
async function call(who: Credentials, method: string, path: string, data?: unknown, status = 200) {
  const response = await app.request(request("/api/v1/me/" + path, who, method, data));
  expect(response.status, method + " " + path).toBe(status);
  const answer = await response.json();
  if (status >= 400) expect(answer.error).toBeTypeOf("string");
  return answer;
}

/** One connection with a pair of tokens. Using the access token also gives the list a last-use time. */
async function connect(userId: string, clientId: string, scope: string) {
  const now = Date.now(), grantId = createId("grant"), secret = OAUTH_ACCESS_TOKEN_PREFIX + createId("access");
  const grant = { userId, grantId, clientId, clientName: "Maps", scope, resource: origin + "/api", grantCreatedAt: now,
    createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000, lastUsedAt: null, revokedAt: null };
  await insertOauthTokens([
    { ...grant, id: createId("refresh"), kind: "refresh" },
    { ...grant, id: hashTokenSecret(secret), kind: "access" },
  ]);
  return { grantId, headers: { authorization: "Bearer " + secret } };
}

it("imports once, matches on repeat and leaves the artifact unfiled after deletion", async () => {
  const { id, headers } = await signIn(), token = await personalToken(id);
  const { slug } = await publication({ ownerId: id });
  const file = { folders: [{ id: "a", name: "Maps" }], assign: { [slug]: "a", unknown: "a", ignored: "b" } };
  const first = await call(token, "POST", "folders/import", file);
  const again = await call(headers, "POST", "folders/import", { ...file, folders: [{ id: "a", name: "MAPS" }] });
  expectFields("Import folders", [first, again]);
  const folder = first.folders[0].id, path = "folders/" + folder;
  expect(first).toMatchObject({ assign: { [slug]: folder }, report: { foldersCreated: 1, foldersMatched: 0, sitesFiled: 1, sitesSkipped: 1 } });
  expect(again).toMatchObject({ assign: { [slug]: folder }, report: { foldersCreated: 0, foldersMatched: 1, sitesFiled: 0, sitesSkipped: 2 } });

  const editor = await connect(id, "maps", "artifacts:write");
  for (const who of [editor.headers, token]) {
    const renamed = await call(who, "PATCH", path, { name: " Trip   maps " });
    expectFields("Rename a folder", [renamed]);
    expect(renamed.ok).toBe(true);
  }
  const invalid = await app.request(new Request(origin + "/api/v1/me/folders/import", { method: "POST", headers, body: "{" }));
  expect(invalid.status).toBe(200);
  expect(await invalid.json()).toMatchObject({ folders: [{ id: folder, name: "Trip maps" }], assign: { [slug]: folder },
    report: { foldersCreated: 0, foldersMatched: 0, sitesFiled: 0, sitesSkipped: 0 } });
  await call(headers, "PATCH", path, { name: " " }, 400);
  await call((await signIn()).headers, "DELETE", path, undefined, 404);
  const deleted = await call(token, "DELETE", path);
  expectFields("Delete a folder", [deleted]);
  expect(deleted).toMatchObject({ deleted: true, id: folder });
  await call(token, "DELETE", path, undefined, 404);
  await call(headers, "PATCH", path, { name: "Lost" }, 404);
  const after = await call(headers, "GET", "folders");
  expect(after.folders).toHaveLength(0);
  expect(after.assign[slug]).toBeUndefined();
});

it("skips a shared destination and refuses to delete it", async () => {
  const { id, headers } = await signIn(), { slug } = await publication({ ownerId: id });
  const { folder } = await call(headers, "POST", "folders", { name: "Maps" }, 201);
  const share = { folderId: folder.id, enabled: true, policy: { audience: "anyone", comments: true } };
  const { confirmation } = await call(headers, "POST", "sharing/scopes", share);
  await call(headers, "POST", "sharing/scopes", { ...share, confirmation });
  const file = { folders: [folder], assign: { [slug]: folder.id } };
  expect(await call(headers, "POST", "folders/import", file)).toMatchObject({ report: { foldersMatched: 1, sitesFiled: 0, sitesSkipped: 1 } });
  await call(headers, "DELETE", "folders/" + folder.id, undefined, 409);
});

it("issues a new secret each time, shows it only once and revokes by id", async () => {
  const { id, headers } = await signIn(), manager = await personalToken(id, "sign-ins");
  const create = () => call(headers, "POST", "tokens", { name: "Laptop" }, 201);
  const first = await create(), second = await create();
  expectFields("Create a personal token", [first, second]);
  expect(first.id).not.toBe(second.id);
  expect(first.token).not.toBe(second.token);
  const listed = await call(manager, "GET", "tokens");
  expectFields("List personal tokens", [listed, await call(headers, "GET", "tokens")]);
  expect(listed.tokens).toContainEqual(expect.objectContaining({ id: first.id, name: "Laptop", scopes: [], expiresAt: null }));
  expect(JSON.stringify(listed)).not.toContain(first.token);
  const path = "tokens/" + first.id;
  await call((await signIn()).headers, "DELETE", path, undefined, 404);
  const revoked = await call(manager, "DELETE", path);
  expectFields("Revoke a personal token", [revoked]);
  expect(revoked.ok).toBe(true);
  await call(headers, "DELETE", path, undefined, 404);
  expect((await call(headers, "GET", "tokens")).tokens).toHaveLength(2);
  const self = "tokens/" + listed.tokens.find(({ scopes }: { scopes: string[] }) => scopes.includes("sign-ins")).id;
  await call(manager, "DELETE", self);
  await call(manager, "DELETE", self, undefined, 401);
});

it("lists each grant and disconnects both its access and refresh tokens", async () => {
  const { id, headers } = await signIn(), manager = await personalToken(id, "sign-ins");
  const maps = await connect(id, "https://maps.example/app.json", "artifacts:read");
  await connect(id, "other", "artifacts:write");
  await call(maps.headers, "GET", "folders");
  const listed = await call(manager, "GET", "connections");
  expectFields("List connected apps", [listed, await call(headers, "GET", "connections")]);
  expect(listed.connections).toContainEqual(expect.objectContaining({ id: maps.grantId, clientHost: "maps.example" }));
  const path = "connections/" + maps.grantId;
  await call((await signIn()).headers, "DELETE", path, undefined, 404);
  const disconnected = await call(manager, "DELETE", path);
  expectFields("Disconnect an app", [disconnected]);
  expect(disconnected).toMatchObject({ ok: true, revoked: 2 });
  await call(headers, "DELETE", path, undefined, 404);
  await call(maps.headers, "GET", "folders", undefined, 401);
  expect((await call(headers, "GET", "connections")).connections).toHaveLength(1);
});

it("requires the right sign-in for each operation and reports the reason for refusal", async () => {
  const { id, headers: { cookie } } = await signIn(), token = await personalToken(id);
  const reader = await connect(id, "reader", "artifacts:read");
  const errors = [];
  for (const [method, path] of [["GET", "tokens"], ["DELETE", "tokens/id"], ["GET", "connections"], ["DELETE", "connections/id"]]) {
    const refusal = await call(token, method, path, undefined, 403);
    expect(refusal).toMatchObject({ code: "insufficient_scope", scope: "sign-ins" });
    errors.push(refusal);
    await call(reader.headers, method, path, undefined, 401);
    await call({}, method, path, undefined, 401);
    if (method === "DELETE") await call({ cookie }, method, path, undefined, 401);
  }
  for (const [method, path] of [["PATCH", "folders/id"], ["DELETE", "folders/id"], ["POST", "folders/import"]]) {
    await call({ cookie }, method, path, undefined, 401);
    expect(await call(reader.headers, method, path, undefined, 403)).toMatchObject({ code: "insufficient_scope", scope: "artifacts:write" });
  }
  const refused: Credentials[] = [{ cookie }, { origin, ...await personalToken(id, "sign-ins") }];
  for (const who of refused) errors.push(await call(who, "POST", "tokens", { name: "Laptop" }, 401));
  errors.push(await call({ cookie, origin }, "POST", "tokens", { name: "x".repeat(81) }, 400));
  errors.push(await call({ cookie, origin }, "POST", "tokens", { name: "x".repeat(4096) }, 413));
  expectFields("Errors for folders and sign-ins", errors);
});

it("rate limits folder changes and token creation", async () => {
  const { headers } = await signIn();
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "1");
  await call(headers, "POST", "folders/import", {});
  for (const [method, path] of [["PATCH", "folders/id"], ["DELETE", "folders/id"], ["POST", "folders/import"], ["POST", "tokens"]]) {
    await call(headers, method, path, undefined, 429);
  }
});
