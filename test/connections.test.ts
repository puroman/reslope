import { expect, it, vi } from "vitest";
import { ConnectionError, createConnections, memoryStores } from "@reslope/connections";

const baseUrl = "https://one.example.test/team";
const account = { subject: "123", email: "a@example.test", displayName: "A" };
const input = { baseUrl, account, label: "Primary" };
const tokens = { accessToken: "example-access", refreshToken: "example-refresh", expiresAt: 200 };
const next = { accessToken: "replacement" };

it("keeps accounts and mounts separate, serializes edits and persists the current id", async () => {
  const stores = memoryStores();
  let time = 10;
  const book = createConnections({ ...stores, now: () => time });
  const [a, b, c] = await Promise.all([
    book.add(input, tokens),
    book.add({ ...input, account: { subject: "456" } }, next),
    book.add({ baseUrl: "https://ONE.example.test:443/other///" }),
  ]);
  expect(a).toMatchObject({ ...input, createdAt: 10, updatedAt: 10, allowInsecureHttp: false });
  expect(b.id).not.toBe(a.id);
  expect(c).toMatchObject({ baseUrl: "https://one.example.test/other", origin: a.origin });
  expect(await book.current()).toEqual(a);
  time = 30;
  await book.rename(b.id, "Other account");
  await book.setCurrent(b.id);
  const reopened = createConnections(stores);
  expect(await reopened.current()).toMatchObject({ id: b.id, label: "Other account", updatedAt: 30 });
  expect(await reopened.readTokens(a.id)).toEqual(tokens);
  expect(await reopened.readTokens(b.id)).toEqual(next);
  expect(await reopened.readTokens(c.id)).toBeNull();
  await reopened.replaceTokens(b.id, tokens);
  expect(await reopened.readTokens(b.id)).toEqual(tokens);
  await reopened.remove(b.id);
  expect(await stores.secrets.read(b.id)).toBeNull();
  expect(await reopened.get(b.id)).toBeNull();
  await expect(reopened.setCurrent(b.id)).rejects.toThrow();
  expect(await reopened.list()).toEqual([a, c]);
  expect(await reopened.current()).toEqual(a);
  await reopened.remove(a.id);
  await reopened.remove(c.id);
  expect(await reopened.current()).toBeNull();
});

it("checks every request, including redirects, before consulting the secret store", async () => {
  const stores = memoryStores();
  const book = createConnections(stores);
  const { id } = await book.add(input, tokens);
  const read = vi.spyOn(stores.secrets, "read");
  const redirect = new URL("//two.example.test/team", baseUrl).href;
  for (const url of [
    redirect, "https://one.example.test.evil.test/team", "https://one.example.test@evil.test/team",
    "https://one.example.test:444/team", "http://one.example.test/team", "blob:" + baseUrl,
    "https://one.example.test/other", baseUrl + "2", baseUrl + "/../elsewhere",
    baseUrl + "/%2E%2e/other", baseUrl + "/..%2fother", baseUrl + "/a%5c..%5c..%5cother",
    baseUrl + "/%252e%252e%252Fother", "//one.example.test/team", "invalid",
  ]) await expect(book.credentialsForRequest(id, url)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  for (const url of [baseUrl, baseUrl + "/api?x=1#ok", "https://ONE.example.test:443/team/a/../b"]) {
    expect(await book.credentialsForRequest(id, url)).toBe(tokens.accessToken);
  }
});

it("allows encoded CLI parameters only inside the mount and rejects decoded traversal", async () => {
  const book = createConnections(memoryStores());
  const { id } = await book.add(input, tokens);
  for (const path of ["/api/v1/operations/" + encodeURIComponent("a/b"),
    "/api/v1/artifacts/slug/connectors/" + encodeURIComponent("50%") + "/run"]) {
    expect(await book.credentialsForRequest(id, baseUrl + path)).toBe(tokens.accessToken);
  }
  for (const path of ["%2Fapi", "/a%2F..%2Fb", "/a%2f.%2fb", "/a%5Cb", "/%255c", "/%00", "/%ZZ"]) {
    await expect(book.credentialsForRequest(id, baseUrl + path)).rejects.toThrow("Request outside connection");
  }
  await expect(book.add({ baseUrl: baseUrl + "/50%25" })).rejects.toThrow("Invalid server URL");
});

it("permits HTTP on loopback and only by explicit opt-in elsewhere", async () => {
  const book = createConnections(memoryStores());
  for (const host of ["localhost", "127.0.0.1", "127.2.3.4", "[::1]"]) {
    const url = "http://" + host + ":8080";
    const connection = await book.add({ baseUrl: url }, tokens);
    expect(connection.allowInsecureHttp).toBe(false);
    expect(await book.credentialsForRequest(connection.id, url + "/")).toBe(tokens.accessToken);
  }
  const http = "http://one.example.test/team";
  const old = await book.add({ baseUrl: http, allowInsecureHttp: true }, tokens);
  expect((await book.get(old.id))?.allowInsecureHttp).toBe(true);
  expect(await book.credentialsForRequest(old.id, http)).toBe(tokens.accessToken);
  const secure = await book.add({ baseUrl, allowInsecureHttp: true }, next);
  await expect(book.credentialsForRequest(secure.id, http)).rejects.toThrow();
  for (const url of [http, "http://127.evil.test", "http://localhost.evil.test", "http://[::]", "ftp://localhost",
    "https://user:example-access@one.example.test", baseUrl + "?example-access", baseUrl + "#example-refresh",
    baseUrl + "%2fother", "invalid-example-access"]) {
    await expect(book.add({ baseUrl: url })).rejects.toThrow("Invalid server URL");
  }
});

it("projects public fields only and never propagates secret-bearing errors or logs", async () => {
  const stores = memoryStores();
  const book = createConnections(stores);
  const extra = { ...input, ...tokens, account: { ...account, tokens } };
  const { id } = await book.add(extra, tokens);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const value of [await stores.store.read(), await book.list()]) {
      expect(JSON.stringify(value)).not.toMatch(/example-access|example-refresh/);
    }
    const fail = async () => { throw new Error(tokens.refreshToken); };
    await expect(book.refresh(id, fail)).rejects.toThrow("Token refresh failed");
    stores.secrets.read = fail;
    await expect(book.readTokens(id)).rejects.toThrow("Connection storage failed");
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

it("shares refresh only within one connection, retries failures and saves rotated tokens", async () => {
  const book = createConnections(memoryStores());
  const a = await book.add(input, tokens);
  const b = await book.add({ baseUrl: "https://two.example.test" }, tokens);
  const rotate = vi.fn(async () => next);
  await expect(book.refresh(a.id, async () => { throw new Error(); })).rejects.toThrow();
  await Promise.all([book.refresh(a.id, rotate), book.refresh(a.id, rotate), book.refresh(b.id, rotate)]);
  expect(rotate).toHaveBeenCalledTimes(2);
  expect(rotate).toHaveBeenCalledWith(tokens, a.baseUrl);
  expect(rotate).toHaveBeenCalledWith(tokens, b.baseUrl);
  expect(await book.readTokens(a.id)).toEqual(next);
});

it("tells the caller why a refresh failed, without the text of an unknown error", async () => {
  const book = createConnections(memoryStores());
  const { id } = await book.add(input, tokens);
  const why = (error: Error) => book.refresh(id, async () => { throw error; }).catch(caught => ({ ...caught, message: caught.message }));
  expect(await why(new ConnectionError("refresh", "Token refresh failed", { reason: "offline" })))
    .toMatchObject({ code: "refresh", detail: { reason: "offline" } });
  const unknown = await why(new Error(tokens.refreshToken));
  expect(unknown).toMatchObject({ code: "refresh", message: "Token refresh failed", detail: undefined });
  expect(JSON.stringify(unknown)).not.toContain(tokens.refreshToken);
  await expect(book.refresh("unknown", async () => next)).rejects.toMatchObject({ code: "unknown", message: "Unknown connection" });
  await book.removeTokens(id);
  await expect(book.refresh(id, async () => next)).rejects.toMatchObject({ code: "no-tokens", message: "Missing tokens" });
  expect(await book.get(id)).not.toBeNull();
});

it.each(["remove", "replace"] as const)("discards an outstanding refresh after %s", async action => {
  const stores = memoryStores();
  const book = createConnections(stores);
  const { id } = await book.add(input, tokens);
  const pending = book.refresh(id, async () => {
    if (action === "remove") await book.remove(id);
    else await book.replaceTokens(id, next);
    return { accessToken: "stale" };
  });
  await expect(pending).rejects.toThrow();
  expect((await stores.secrets.read(id))?.tokens ?? null).toEqual(action === "remove" ? null : next);
});

it("migrates unversioned lists and leaves secrets intact on missing or corrupt metadata", async () => {
  const stores = memoryStores();
  const book = createConnections(stores);
  expect(await book.list()).toEqual([]);
  const a = await book.add(input, tokens);
  await stores.store.write(JSON.stringify({ connections: [a] }));
  expect(await book.current()).toEqual(a);
  await book.rename(a.id, "Updated");
  expect(JSON.parse((await stores.store.read())!).version).toBe(1);
  for (const raw of ["", "{", "null", '{"connections":[{}]}', '{"version":{"toString":false}}']) {
    await stores.store.write(raw);
    expect(await book.list()).toEqual([]);
    expect((await stores.secrets.read(a.id))?.tokens).toEqual(tokens);
  }
  await stores.store.write(JSON.stringify({ version: 2, connections: [] }));
  await expect(book.add(input)).rejects.toThrow();
});

it("keeps valid rows and their selection through edits despite malformed rows and duplicate ids", async () => {
  const stores = memoryStores();
  const book = createConnections(stores);
  const a = await book.add(input, tokens);
  const b = await book.add({ baseUrl: "https://other.example.test" }, next);
  await stores.store.write(JSON.stringify({ version: 1, currentId: b.id,
    connections: [{ ...a, baseUrl: "bad" }, a, null, { ...a, label: "duplicate" }, b] }));
  expect(await book.list()).toEqual([a, b]);
  await book.rename(a.id, "Renamed");
  const reopened = createConnections(stores);
  expect(await reopened.current()).toEqual(b);
  expect(await reopened.readTokens(a.id)).toEqual(tokens);
  expect(await reopened.readTokens(b.id)).toEqual(next);
  expect(JSON.parse((await stores.store.read())!).connections).toHaveLength(2);
});

it("removes a substituted address without using, deleting or reassigning its mismatched secret", async () => {
  const stores = memoryStores();
  const book = createConnections(stores);
  const a = await book.add(input, tokens);
  const other = "https://other.example.test";
  await stores.store.write(JSON.stringify({ connections: [{ ...a, baseUrl: other, origin: other }] }));
  await expect(book.credentialsForRequest(a.id, other)).rejects.toThrow();
  await expect(book.replaceTokens(a.id, next)).rejects.toThrow();
  await book.remove(a.id);
  expect(await book.list()).toEqual([]);
  expect(await book.current()).toBeNull();
  await expect(createConnections({ ...stores, createId: () => a.id }).add({ baseUrl: other })).rejects.toThrow();
  expect((await stores.secrets.read(a.id))?.tokens).toEqual(tokens);
});

it("rolls back newly written tokens when the public list cannot be saved", async () => {
  const stores = memoryStores();
  const book = createConnections({ ...stores, createId: () => "fresh" });
  stores.store.write = async () => { throw new Error(tokens.accessToken); };
  await expect(book.add(input, tokens)).rejects.toThrow("Connection storage failed");
  expect(await book.list()).toEqual([]);
  expect(await stores.secrets.read("fresh")).toBeNull();
});

it("imports known CLI hosts, keeps the configured mount current and reports HTTP", async () => {
  const book = createConnections(memoryStores());
  const legacy = {
    baseUrl: "http://one.example.test:8080/team/", email: account.email,
    knownBaseUrls: ["https://two.example.test"],
    tokens: { "one.example.test_8080": "example-access", "two.example.test": "replacement", unknown: "untouched" },
  };
  const result = await book.importCliConfig(legacy);
  const [a, b] = result.connections;
  expect(await book.current()).toEqual(a);
  expect(a).toMatchObject({ allowInsecureHttp: true, account: { email: account.email }, baseUrl: legacy.baseUrl.slice(0, -1) });
  expect(result.insecureHttp).toEqual([a.id]);
  expect(await book.readTokens(a.id)).toEqual({ accessToken: tokens.accessToken });
  expect(await book.readTokens(b.id)).toEqual(next);
  expect(result.skipped).toEqual([{ key: "unknown", reason: "unknown-url" }]);
  expect(JSON.stringify(result)).not.toMatch(/example-access|replacement|untouched/);
  expect(legacy.tokens.unknown).toBe("untouched");
});

it("leaves lost schemes, colliding CLI keys and multiple mounts unresolved", async () => {
  const book = createConnections(memoryStores());
  const legacy = {
    baseUrl, knownBaseUrls: ["http://one.example.test/team", "https://two.test:8443", "https://two.test_8443",
      "https://three.test/a", "https://three.test/b"],
    tokens: { "one.example.test": "one", "two.test_8443": "two", "three.test": "three" },
  };
  const result = await book.importCliConfig(legacy);
  expect(result.skipped).toEqual(Object.keys(legacy.tokens).map(key => ({ key, reason: "ambiguous-url" })));
  for (const connection of await book.list()) expect(await book.readTokens(connection.id)).toBeNull();
  expect((await book.importCliConfig({ tokens: { orphan: "untouched" } })).skipped)
    .toEqual([{ key: "orphan", reason: "unknown-url" }]);
});

it("uses identical display rules for native and web file review", async () => {
  const { readFile } = await import("node:fs/promises");
  const [source, generated] = await Promise.all(["connections", "contracts"].map(name =>
    readFile(new URL("../packages/" + name + "/src/names.ts", import.meta.url), "utf8")));
  expect(generated).toBe("// Generated by scripts/sync-connections.mjs. Do not edit directly.\n" + source);
});
