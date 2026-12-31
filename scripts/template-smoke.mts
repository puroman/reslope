/** Run against a disposable account after upgrading. Uses only the public, mounted HTTP API. */
import assert from "node:assert/strict";

type Transport = (input: Request) => Promise<Response>;

export async function verifyTemplates(base: string, token: string, send: Transport = request => fetch(request)) {
  const url = new URL(base);
  if (url.username || url.password || url.search || url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("Use an HTTPS installation URL or a loopback address, without credentials, query or fragment.");
  }
  const root = url.href.replace(/\/+$/, "") + "/api/v1/";
  const call = async (path: string, method = "GET", body?: unknown) => {
    const result = await send(new Request(root + path, {
      method, redirect: "error", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    assert(result.ok, method + " " + path + " returned " + result.status);
    return result.json();
  };
  const key = () => crypto.randomUUID();
  const segment = (text: string) => { assert.match(text, /^[a-zA-Z0-9_-]+$/); return text; };
  assert((await call("instance")).features.includes("template-library"), "Server does not advertise templates.");
  const found = await call("templates?scope=builtin&q=track%20sales%20opportunities");
  assert.equal(found.templates[0]?.id, "builtin-crm");
  const detail = await call("templates/builtin-crm");
  assert(detail.files.includes("index.html"));
  const input = { title: "Template acceptance " + key(), requestId: key() };
  const copy = await call("templates/builtin-crm/use", "POST", input);
  const artifact = "artifacts/" + segment(copy.slug);
  try {
    assert.equal((await call(artifact + "/sharing")).access, "private");
    assert.equal((await call("templates/builtin-crm/use", "POST", input)).slug, copy.slug);
    const edit = await call(artifact + "/edit?expected_version=" + segment(copy.versionId), "POST",
      { path: "index.html", content: "<h1>Synthetic template check</h1>" });
    const source = await call("templates/source/" + copy.slug);
    assert.equal(source.versionId, edit.versionId);
    assert.deepEqual(source.files, ["index.html"]);
    const save = { slug: copy.slug, versionId: edit.versionId, title: input.title, confirmFiles: true, requestId: key() };
    const saved = await call("templates", "POST", save);
    const template = "templates/" + segment(saved.id);
    try {
      assert.equal(saved.scope, "personal");
      assert.equal((await call(template)).sourceSlug, copy.slug);
      assert.equal((await call("templates", "POST", save)).id, saved.id);
      assert.equal((await call(template, "PATCH", { title: "Updated synthetic template" })).title, "Updated synthetic template");
    } finally { await call(template, "DELETE"); }
  } finally { await call(artifact, "DELETE"); }
}

if (import.meta.main) {
  const { RESLOPE_URL: base, RESLOPE_TOKEN: token } = process.env;
  if (!base || !token) throw new Error("Set RESLOPE_URL and RESLOPE_TOKEN for a disposable test account.");
  await verifyTemplates(base, token);
  console.log("Verified discovery, private copy, edit, personal save, retries and removal.");
}
