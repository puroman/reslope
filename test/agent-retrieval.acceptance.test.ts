import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { DEFAULT_RETRIEVAL_BUDGETS, parseLocator } from "@reslope/contracts/retrieval";
import { closeDbForTests } from "@/lib/db";
import { insertPublishToken } from "@/lib/db-accounts";
import { readContentIndex } from "@/lib/db-content-index";
import { hashTokenSecret } from "@/lib/publish-token";
import { editSite } from "@/lib/sites";
import { searchSites } from "@/lib/lookup";
import { flushAfterResponseForTests as flushTextIndexForTests } from "@/lib/deferred-work";
import { GET as SEARCH } from "@/lib/application/find";
import { GET as TEXT } from "@/lib/application/site-text";
import { GET as MY_SITES } from "@/lib/application/account/inventory";
import { POST as mintToken } from "@/lib/application/identity/tokens";
import { POST as mcpPost, GET as mcpGet } from "@/lib/mcp/transport";
import { mintSession } from "@/lib/session";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { ReslopeClient } from "../cli/src/client";
import { publishRetrievalCorpus, type CorpusMarker, type RetrievalCorpus } from "./fixtures/retrieval-corpus";
import { readVersionFile, testAudit } from "./helpers";

interface RetrievalTransports<Question> {
  http(question: Question): Promise<Response>;
  mcp(question: Question): Promise<Pick<CallToolResult, "structuredContent" | "content">>;
  cli(question: Question): Promise<string>;
}
async function expectRetrievalParity<Question>(question: Question, transports: RetrievalTransports<Question>) {
  const http = await (await transports.http(question)).json();
  const mcp = await transports.mcp(question);
  const cli = JSON.parse(await transports.cli(question));
  const text = mcp.content.find(block => block.type === "text");
  const mcpAnswer = mcp.structuredContent ?? JSON.parse(text?.text ?? "");
  expect(mcpAnswer, "MCP and HTTP answer").toStrictEqual(http);
  expect(cli, "CLI and HTTP answer").toStrictEqual(http);
}

const B = "http://localhost";
const dirs: string[] = [];
let corpus: RetrievalCorpus;
let auth: Record<string, string>;
let cookie = "";

async function resetPostgres(): Promise<void> {
  if (process.env.RESLOPE_DB_DRIVER !== "postgres") return;
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: process.env.RESLOPE_DATABASE_URL, max: 1 });
  try { await pool.query("TRUNCATE users, sites, admin_log, publish_tokens, sessions, upload_sessions, site_texts CASCADE"); }
  catch (error) { if ((error as { code?: string }).code !== "42P01") throw error; }
  finally { await pool.end(); }
}

beforeAll(async () => {
  await resetPostgres();
  const dir = mkdtempSync(join(tmpdir(), "retrieval-corpus-"));
  dirs.push(dir);
  process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_CREATE_POLICY = "open";
  process.env.RESLOPE_DEFAULT_VISIBILITY = "private";
  process.env.RESLOPE_OIDC_ISSUER = "https://idp.example/oidc";
  process.env.RESLOPE_OIDC_CLIENT_ID = "cid";
  process.env.RESLOPE_OIDC_CLIENT_SECRET = "secret";
  __resetRateLimitForTests();
  corpus = await publishRetrievalCorpus();
  const secret = `ahp_${corpus.ownerId}`;
  await insertPublishToken({ id: hashTokenSecret(secret), userId: corpus.ownerId, name: "t", createdAt: Date.now() });
  auth = { authorization: `Bearer ${secret}` };
  const session = await mintSession(new Request(B), corpus.ownerId);
  cookie = session.cookie.split(";")[0];
}, 180_000);

afterAll(async () => {
  await closeDbForTests();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.RESLOPE_DATA_DIR;
  delete process.env.RESLOPE_CREATE_POLICY;
  for (const key of ["RESLOPE_DEFAULT_VISIBILITY", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET"]) delete process.env[key];
});

async function findSlugs(query: string): Promise<string[]> {
  return (await searchSites({ userId: corpus.ownerId }, query, 10)).map((r) => r.slug);
}

async function foundMarker(marker: CorpusMarker): Promise<boolean> {
  const hits = await searchSites({ userId: corpus.ownerId }, marker.query, 10);
  return hits.some(hit => hit.slug === marker.slug && hit.matched === "all" && hit.matches?.some(match =>
    match.file === marker.file && match.snippet.includes(marker.phrase)));
}

async function expectFound(marker: CorpusMarker): Promise<void> {
  expect(await foundMarker(marker), marker.id).toBe(true);
}

const readText = (slug: string, query = "") =>
  TEXT(new Request(`${B}/api/v1/artifacts/${slug}/text${query}`, { headers: auth }), { params: Promise.resolve({ slug }) });

const app = publicationRoutes(new AbortController().signal);

describe("coverage: one planted marker per row of plan section 2, found by find", () => {
  it("HTML prose, title and description are found by find", async () => {
    await expectFound(corpus.marker("prose"));
    await expectFound(corpus.marker("folder-index"));
    expect(await findSlugs("quadrant")).toContain(corpus.artifacts["prose"].slug); // title only
    expect(await findSlugs("solstice")).toContain(corpus.artifacts["prose"].slug); // description only
  });

  it("markdown and text files are found by find", async () => {
    await expectFound(corpus.marker("markdown"));
    await expectFound(corpus.marker("text-file"));
  });

  it("CJK prose is found by find", async () => {
    await expectFound(corpus.marker("cjk"));
  });

  it("a PDF uploaded as a document is found by find", async () => {
    await expectFound(corpus.marker("pdf-doc"));
  });

  it("Coverage (C7/C8): a PDF inside a folder is found by find", async () => {
    await expectFound(corpus.marker("folder-pdf"));
  });

  it("Coverage (C7/C8): inline script data, template and SVG text are found by find", async () => {
    await expectFound(corpus.marker("template"));
    await expectFound(corpus.marker("json-script"));
    await expectFound(corpus.marker("svg-text"));
  });

  it("Coverage (C7/C8): a 700 KB single-file page rendered from an inline script object is found by find", async () => {
    await expectFound(corpus.marker("script-page"));
  });

  it("Coverage (C7/C8): .js, .json and .csv files next to the page are found by find", async () => {
    await expectFound(corpus.marker("folder-js"));
    await expectFound(corpus.marker("folder-json"));
    await expectFound(corpus.marker("folder-csv"));
  });

  it("Coverage (C6/C8): text past 300,000 characters and past the 50th file is found by find", async () => {
    await expectFound(corpus.marker("long-prose"));
    await expectFound(corpus.marker("past-fiftieth-file"));
  });

  it.fails("Coverage (C9): a live data document is found by find", async () => {
    await expectFound(corpus.marker("live-data"));
  });

  it.fails("Coverage (O1): text computed at runtime is found by find", async () => {
    await expectFound(corpus.marker("runtime"));
  });

  it.fails("Coverage (O2): text only inside an image is found by find", async () => {
    await expectFound(corpus.marker("image"));
  });

  it.fails("Coverage (O3): a comment thread is found by find", async () => {
    await expectFound(corpus.marker("comment"));
  });
});

describe("plan section 1 done-when lines", () => {
  it.fails("Coverage (C6 C7 C9 O1 O2 O3): every planted marker is found by find", async () => {
    let found = 0;
    for (const marker of corpus.markers) {
      if (await foundMarker(marker)) found++;
    }
    console.log(`[retrieval-coverage] ${found}/${corpus.markers.length} markers found by find`);
    expect(found).toBe(corpus.markers.length);
  });

  it("the corpus helper returns a parseable expected locator for every marker", () => {
    for (const marker of corpus.markers) {
      expect(parseLocator(marker.at), marker.id).toEqual(marker.locator);
      expect(corpus.locatorFor(marker.id)).toBe(marker.at);
      if (marker.locator.scope === "text") expect(marker.locator.path).toBe(marker.file);
    }
  });

  it("Reach (C2): a tail passage of a large source file is read within the read budget", async () => {
    const budget = DEFAULT_RETRIEVAL_BUDGETS.readChars;
    const script = corpus.marker("script-page");
    const sourceRead = await (await readText(
      script.slug,
      `?file=index.html&offset=${Math.max(0, script.byteOffset - 100)}&max_chars=${budget}`,
    )).json() as { text: string };
    expect(sourceRead.text.length).toBeLessThanOrEqual(budget);
    expect(sourceRead.text).toContain(script.phrase);

  });

  it("Reach (C8): a tail passage beyond the assembled text cap is available", async () => {
    const budget = DEFAULT_RETRIEVAL_BUDGETS.readChars;
    const long = corpus.marker("long-prose");
    const textRead = await (await readText(
      long.slug,
      `?offset=${Math.max(0, long.chars - 100)}&max_chars=${budget}`,
    )).json() as { text: string };
    expect(textRead.text.length).toBeLessThanOrEqual(budget);
    expect(textRead.text).toContain(long.phrase);
  });

  it("Cost: a default find answer is at most the find budget in characters", async () => {
    const res = await SEARCH(new Request(`${B}/api/v1/search?q=the`, { headers: auth }));
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json()).length).toBeLessThanOrEqual(DEFAULT_RETRIEVAL_BUDGETS.findChars);
  });

  it("Cost (C3): a grep answer is at most the grep budget in characters", async () => {
    const marker = corpus.marker("prose");
    const res = await app.fetch(new Request(
      `${B}/api/v1/artifacts/${marker.slug}/grep?q=${encodeURIComponent(marker.phrase)}`,
      { headers: auth },
    ));
    expect(res.status).toBe(200);
    const body = await res.json() as { matches: { match: string }[] };
    expect(body.matches.map((m) => m.match)).toContain(marker.phrase);
    expect(JSON.stringify(body).length).toBeLessThanOrEqual(DEFAULT_RETRIEVAL_BUDGETS.grepChars);
  });

  it("Cost: a listing page is at most the listing budget in characters", async () => {
    const res = await MY_SITES(new Request(`${B}/api/v1/me/artifacts`, { headers: auth }));
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json()).length).toBeLessThanOrEqual(DEFAULT_RETRIEVAL_BUDGETS.listChars);
  });

  it("Cost (C5): changing one line of a 700 KB file sends under the edit budget", async () => {
    const artifact = corpus.artifacts["script-page"];
    const requestBody = JSON.stringify({
      path: "index.html",
      edits: [{ old_str: "tundra velvet archive", new_str: "tundra silver archive" }],
    });
    expect(requestBody.length).toBeLessThan(DEFAULT_RETRIEVAL_BUDGETS.editRequestChars);
    const res = await app.fetch(new Request(
      `${B}/api/v1/artifacts/${artifact.slug}/edit?expected_version=${artifact.versionId}`,
      {
        method: "POST",
        headers: { cookie, origin: B, "content-type": "application/json" },
        body: requestBody,
      },
    ));
    expect(res.status).toBe(200);
    const body = await res.json() as { versionId?: string; id?: string };
    const versionId = body.versionId ?? body.id;
    expect(versionId).toBeTruthy();
    expect(await readVersionFile(artifact.siteId, versionId!, "index.html")).toContain("tundra silver archive");
  });

  it("Update (C6/C8): editing one file re-indexes correctly and an identical re-upload extracts nothing", async () => {
    const artifact = corpus.artifacts["markdown"];
    const original = artifact.sources["notes.md"];
    const edited = original.replace("willow quartz beacon", "willow quartz lantern");
    await editSite(artifact.slug, { path: "notes.md", content: edited }, testAudit());
    await flushTextIndexForTests();
    expect(await findSlugs("willow quartz lantern")).toContain(artifact.slug);
    expect(await findSlugs("summit cinder papertrail")).toContain(artifact.slug); // sibling file untouched

    const { createSite } = await import("@/lib/sites");
    const { folderFiles } = await import("./helpers");
    const fresh = await createSite({
      mode: "folder",
      files: folderFiles({ ...artifact.sources, "notes.md": edited }),
    }, { ownerId: corpus.ownerId });
    await flushTextIndexForTests();
    expect(await findSlugs("willow quartz lantern")).toContain(fresh.site.slug);

    // The database may return the files in any order.
    const indexed = async () => new Set((await readContentIndex(artifact.siteId))!.files);
    const before = await indexed();
    await editSite(artifact.slug, { path: "notes.md", content: edited }, testAudit());
    await flushTextIndexForTests();
    expect(await indexed()).toEqual(before);
  });

  it("Parity (C8): HTTP, MCP and CLI return the same answer for the same question and viewer", async () => {
    const phrase = corpus.marker("prose").phrase;
    const minted = await mintToken(new Request(`${B}/api/v1/me/tokens`, {
      method: "POST",
      headers: { cookie, origin: B, "content-type": "application/json" },
      body: JSON.stringify({ name: "parity" }),
    }));
    expect(minted.status).toBe(201);
    const { token } = await minted.json() as { token: string };
    const client = new Client({ name: "acceptance", version: "1" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${B}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (input, init) => {
          const request = new Request(input, init);
          return request.method === "POST" ? mcpPost(request) : mcpGet();
        },
      }));
      const cli = new ReslopeClient({
        baseUrl: B,
        token,
        fetch: async (input, init) => SEARCH(new Request(input, init)),
      });
      await expectRetrievalParity(phrase, {
        http: async (q) => SEARCH(new Request(`${B}/api/v1/search?q=${encodeURIComponent(q)}`, { headers: auth })),
        mcp: async (q) => {
          const result = await client.callTool({ name: "reslope_find", arguments: { query: q } });
          return {
            structuredContent: "structuredContent" in result ? result.structuredContent : undefined,
            content: "content" in result ? result.content : [],
          } as unknown as Pick<CallToolResult, "structuredContent" | "content">;
        },
        cli: async (q) => JSON.stringify(await cli.search(q)),
      });
    } finally {
      await client.close();
    }
  });

  it.todo("Speed (C8): find answers in under 300 ms and grep in under 150 ms at p95 on a 2,000-artifact fixture");
  it.todo("Agents succeed (C11): two harnesses answer at least as often as before, with fewer calls and characters");
});
