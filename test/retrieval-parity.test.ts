import { isolatePostgres } from "./fixtures/isolated-postgres";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CallToolResultSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RETRIEVAL_BUDGETS, parseLocator, renderRetrievalHttpCall, RETRIEVAL_ERROR_HINTS, type PatchRequest, type PatchAnswer } from "@reslope/contracts/retrieval";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { accountRoutes } from "../apps/api/src/http/account-routes";
import { run } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertOauthTokens, upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { GET as mcpGet, POST as mcpPost } from "@/lib/mcp/transport";
import { SCOPE_READ, SCOPE_WRITE } from "@/lib/delegation/scopes";
import { hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { hashToken } from "@/lib/share";
import { createSite } from "@/lib/sites";
import { flushAfterResponseForTests as flushTextIndexForTests } from "@/lib/deferred-work";
import { getStorage } from "@/lib/storage";

import { folderFiles } from "./helpers";

interface RetrievalTransports<Question> {
  http(question: Question): Promise<Response>;
  mcp(question: Question): Promise<Pick<CallToolResult, "structuredContent" | "content">>;
  cli(question: Question): Promise<string>;
}

export async function expectRetrievalParity<Question>(question: Question, transports: RetrievalTransports<Question>) {
  const http = await (await transports.http(question)).json();
  const mcp = await transports.mcp(question);
  const cli = JSON.parse(await transports.cli(question));
  const text = mcp.content.find(block => block.type === "text");
  const mcpAnswer = mcp.structuredContent ?? JSON.parse(text?.text ?? "");

  expect(mcpAnswer, "MCP and HTTP answer").toStrictEqual(http);
  expect(cli, "CLI and HTTP answer").toStrictEqual(http);
}

isolatePostgres();

const origin = "https://retrieval.example.test";
const routes = publicationRoutes(new AbortController().signal);
const fixtureSites: string[] = [];

afterEach(async () => {
  await flushTextIndexForTests();
  for (const id of fixtureSites.splice(0)) await rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
  await closeDbForTests();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function fixture(scope = SCOPE_READ) {
  const owner = await upsertUser({ authProvider: "test", providerSubject: "retrieval-owner", email: "owner@example.test", emailVerified: true });
  const result = await createSite({ mode: "folder", files: folderFiles({
    "index.html": "<p>Shared needle</p>",
    "dir/notes.txt": "🙂 NEEDLE first\nneedle second",
    "unmatched.txt": "needle",
  }) }, { ownerId: owner.id });
  fixtureSites.push(result.site.id);
  const token = OAUTH_ACCESS_TOKEN_PREFIX + createId("oauth");
  const now = Date.now();
  await insertOauthTokens([{
    id: hashTokenSecret(token), kind: "access", grantId: createId("grant"), userId: owner.id,
    clientId: "https://client.test", clientName: "Retrieval fixture", scope, resource: origin + "/mcp",
    grantCreatedAt: now, createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000,
    lastUsedAt: null, revokedAt: null,
  }]);
  return { ...result, token };
}

describe("retrieval transport parity", () => {
  it("finds the same ranked passages through HTTP, MCP and CLI JSON mode", async () => {
    const { site, token } = await fixture();
    await flushTextIndexForTests();
    vi.stubEnv("RESLOPE_TOKEN", token);
    const headers = { authorization: "Bearer " + token };
    const api = async (input: RequestInfo | URL, init?: RequestInit) => routes.fetch(new Request(input, init));
    const client = new Client({ name: "retrieval-parity-find", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        return request.method === "POST" ? mcpPost(request) : mcpGet();
      },
    }));
    const args = { query: "shared needle", passages: 1, max_chars: 6000 };
    const call = renderRetrievalHttpCall({ op: "find", args });
    const http = () => api(origin + call.path, { headers });
    try {
      await expectRetrievalParity(args, {
        http,
        mcp: async arguments_ => CallToolResultSchema.parse(await client.callTool({ name: "reslope_find", arguments: arguments_ })),
        cli: async () => {
          const out: string[] = [], err: string[] = [];
          const code = await run(["--base", origin, "--json", "find", args.query, "--passages", "1", "--max-chars", "6000"], {
            out: line => out.push(line), err: line => err.push(line), stdin: async () => "",
          }, baseUrl => new ReslopeClient({ baseUrl, token, fetch: api, retries: 0 }));
          expect(code, err.join("\n")).toBe(0);
          return out.join("\n");
        },
      });
      expect(await (await http()).json()).toMatchObject({ results: [{
        slug: site.slug, matched: "all", matches: [{ file: "index.html", snippet: "Shared needle" }],
      }] });
    } finally {
      await client.close();
    }
  });
  it("pages through the same artifact listings", async () => {
    const { site, token } = await fixture();
    const owner = await upsertUser({ authProvider: "test", providerSubject: "retrieval-owner", email: "owner@example.test", emailVerified: true });
    const slugs = [site.slug];
    for (let i = 0; i < 119; i++) {
      const seeded = await createSite({ mode: "folder", files: folderFiles({ "index.html": `<p>Listing seed ${i}</p>` }) }, { ownerId: owner.id });
      slugs.push(seeded.site.slug);
      fixtureSites.push(seeded.site.id);
    }
    vi.stubEnv("RESLOPE_TOKEN", token);
    const headers = { authorization: "Bearer " + token };
    const account = accountRoutes();
    const api = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      return new URL(request.url).pathname === "/api/v1/me/artifacts" ? account.fetch(request) : routes.fetch(request);
    };
    const client = new Client({ name: "retrieval-parity-listing", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        return request.method === "POST" ? mcpPost(request) : mcpGet();
      },
    }));
    const httpPage = async (query: string) => {
      const res = await api(origin + "/api/v1/me/artifacts?" + query, { headers });
      expect(res.status).toBe(200);
      return res.json();
    };
    try {
      const args = { limit: 50 };
      await expectRetrievalParity(args, {
        http: () => api(origin + "/api/v1/me/artifacts?limit=50", { headers }),
        mcp: async a => CallToolResultSchema.parse(await client.callTool({ name: "reslope_find", arguments: a })),
        cli: async () => {
          const out: string[] = [], err: string[] = [];
          const code = await run(["--base", origin, "--json", "find", "-n", "50"], {
            out: line => out.push(line), err: line => err.push(line), stdin: async () => "",
          }, (baseUrl, cliToken) => new ReslopeClient({ baseUrl, token: cliToken, fetch: api, retries: 0 }));
          expect(code, err.join("\n")).toBe(0);
          expect(err.at(-1)).toContain("--cursor=");
          expect(err.at(-1)).toContain(`--base=${origin} `);
          expect(err.at(-1)).toContain("--json");
          return out.join("\n");
        },
      });
      const pages = [await httpPage("limit=50")];
      while (pages.at(-1).hasMore) {
        pages.push(await httpPage(`limit=50&cursor=${encodeURIComponent(pages.at(-1).nextCursor)}`));
      }
      expect(pages).toHaveLength(3);
      expect(pages.every(p => p.owned.length <= 50)).toBe(true);
      for (const page of pages) {
        expect(page).toMatchObject({ scope: "mine", total: 120, collaborating: [] });
        expect(JSON.stringify(page).length).toBeLessThanOrEqual(DEFAULT_RETRIEVAL_BUDGETS.listChars);
        for (const row of page.owned) {
          expect(Object.values(row)).not.toContain(null);
          expect(row).not.toHaveProperty("takenDownAt");
        }
      }
      expect(pages[0]).toMatchObject({ hasMore: true, next: pages[0].nextCursor });
      expect(pages[2]).toMatchObject({ hasMore: false, nextCursor: null, next: null });
      const rows = pages.flatMap(p => p.owned);
      expect(new Set(rows.map(r => r.slug))).toEqual(new Set(slugs));
      const sorted = [...rows].sort((a, b) => b.updatedAt - a.updatedAt || (a.slug < b.slug ? -1 : 1));
      expect(rows).toEqual(sorted);
      const legacy = await (await api(origin + "/api/v1/me/artifacts", { headers })).json();
      expect(legacy.owned).toHaveLength(120);
      expect(legacy).not.toHaveProperty("total");
      const invalid = await api(origin + "/api/v1/me/artifacts?limit=201", { headers });
      expect(invalid.status).toBe(400);
    } finally {
      await client.close();
    }
  });
  it("greps the same literal matches and cursors with a read-only OAuth grant", async () => {
    const { site, version, token } = await fixture();
    vi.stubEnv("RESLOPE_TOKEN", token);
    const headers = { authorization: "Bearer " + token };
    const client = new Client({ name: "retrieval-parity", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        return request.method === "POST" ? mcpPost(request) : mcpGet();
      },
    }));
    const args = {
      slug: site.slug, q: "needle", in: "source" as const, file: "dir/**/*.txt",
      case: false, context: 5, limit: 1, version_id: version.id,
    };
    const question = { op: "grep" as const, args };
    const path = renderRetrievalHttpCall(question).path;
    const api = async (input: RequestInfo | URL, init?: RequestInit) => routes.fetch(new Request(input, init));
    const http = () => api(origin + path, { headers });
    async function cli(argv: string[], expectedCode: number) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await run(["--base", origin, ...argv], {
        out: line => out.push(line), err: line => err.push(line), stdin: async () => "",
      }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: api, retries: 0 }));
      expect(code, err.join("\n")).toBe(expectedCode);
      return { out, err };
    }
    const flags = ["--source", "--file", args.file, "-i", "-C", "5", "-m", "1", "--version-id", version.id];
    try {
      await expectRetrievalParity(args, {
        http,
        mcp: async a => CallToolResultSchema.parse(await client.callTool({ name: "reslope_grep", arguments: a })),
        cli: async a => {
          const { out, err } = await cli(["--json", "grep", a.q, a.slug, ...flags], 0);
          expect(err.at(-1)).toContain("--cursor=");
          expect(err.at(-1)).toContain("--json");
          return out.join("\n");
        },
      });
      const first = await (await http()).json();
      expect(first).toMatchObject({ count: 1, scanned: 1, skipped: [], matches: [{
        file: "dir/notes.txt", at: "source:dir/notes.txt@5", match: "NEEDLE", line: 1,
      }] });
      const continued = await cli(["grep", args.q, args.slug, ...flags, "--cursor", first.next], 0);
      expect(continued).toEqual({ out: [expect.stringMatching(/\tsource:dir\/notes.txt@18\t.*needle/)], err: [] });
      const human = await cli(["grep", args.q, args.slug, ...flags, "-l"], 0);
      expect(human).toEqual({ out: [site.slug + "\t" + site.title], err: [] });
      expect(await cli(["grep", "missing pattern", args.slug], 1)).toEqual({ out: [], err: [] });
      expect((await cli(["grep", ".", args.slug], 2)).err).toContain(RETRIEVAL_ERROR_HINTS.pattern_too_short);
    } finally {
      await client.close();
    }
  });

  it("gives text recovery to a reader before inspecting original files", async () => {
    const { site, version } = await fixture();
    const path = origin + "/api/v1/artifacts/" + site.slug + "/grep?q=needle";
    await flushTextIndexForTests();
    const list = vi.spyOn(getStorage(), "list");
    const res = await routes.request(path + "&in=source&file=unmatched.txt");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      code: "source_access_required",
      message: "Source access is required to search original files.",
      hint: RETRIEVAL_ERROR_HINTS.source_access_required,
      next: { op: "grep", args: { q: "needle", in: "text", slug: site.slug, version_id: version.id } },
    });
    expect(list).not.toHaveBeenCalled();
    const text = await routes.request(path);
    expect(text.status).toBe(200);
    const answer = await text.json();
    expect(answer.matches[0]).toMatchObject({ file: "index.html", match: "needle" });
    expect(parseLocator(answer.matches[0].at)).toMatchObject({ scope: "text", kind: "file", path: "index.html", chars: expect.any(Number) });
  });
  it("allows extracted grep but denies source grep through a view-only share", async () => {
    vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
    const { site, version } = await fixture();
    const token = createId("share");
    await createShare({
      id: createId("link"), siteId: site.id, tokenHash: hashToken(token), policy: "public",
      mode: "view", versionId: version.id, expiresAt: null, passcodeHash: null, label: null,
      createdBy: site.ownerId, createdAnonId: null,
    });
    const path = origin + "/api/v1/artifacts/" + site.slug + "/grep?q=needle";
    const headers = { "x-artifact-share": token };
    expect((await routes.request(path)).status).toBe(404);
    expect((await routes.request(path, { headers })).status).toBe(200);
    const denied = await routes.request(path + "&in=source", { headers });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      code: "source_access_required",
      hint: RETRIEVAL_ERROR_HINTS.source_access_required,
      next: { op: "grep", args: { in: "text", slug: site.slug, q: "needle", version_id: version.id } },
    });
  });

  it("applies the same patch and returns the same change locators through HTTP, MCP and both CLI forms", async () => {
    const dir = await mkdtemp(join(tmpdir(), "retrieval-patch-"));
    const editsFile = join(dir, "edits.json");
    const path = "dir/notes.txt";
    const replacement = { old_str: "NEEDLE", new_str: "章" };
    const edits = [replacement];
    await writeFile(editsFile, JSON.stringify(edits));
    const client = new Client({ name: "retrieval-parity", version: "1" });
    const answers: PatchAnswer[] = [];
    try {
      for (const transport of ["http", "mcp", "cli-inline", "cli-file"]) {
        const { site, version, token } = await fixture(SCOPE_READ + " " + SCOPE_WRITE);
        const args: PatchRequest = { slug: site.slug, path, expected_version: version.id, edits };
        const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
        let answer: PatchAnswer;
        if (transport === "http") {
          const call = renderRetrievalHttpCall({ op: "edit", args });
          const response = await routes.request(origin + call.path, { method: call.method, headers, body: JSON.stringify(call.body) });
          expect(response.status).toBe(200);
          answer = await response.json();
        } else if (transport === "mcp") {
          await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
            requestInit: { headers }, fetch: async (input, init) => {
              const request = new Request(input, init);
              return request.method === "POST" ? mcpPost(request) : mcpGet();
            },
          }));
          const call = { name: "reslope_edit", arguments: { ...args, operation_key: "fixture-parity-key" } };
          const result = CallToolResultSchema.parse(await client.callTool(call));
          expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
          answer = result.structuredContent as unknown as PatchAnswer;
          expect((await client.callTool(call)).structuredContent).toEqual(answer);
        } else {
          vi.stubEnv("RESLOPE_TOKEN", token);
          const out: string[] = [];
          const err: string[] = [];
          const flags = transport === "cli-file"
            ? ["--edits", editsFile] : ["--old", replacement.old_str, "--new", replacement.new_str];
          const code = await run(["--base", origin, "--json", "edit", args.slug, path, "--expected-version", version.id, ...flags], {
            out: line => out.push(line), err: line => err.push(line), stdin: async () => "",
          }, (baseUrl, token) => new ReslopeClient({
            baseUrl, token, retries: 0, fetch: async (input, init) => routes.fetch(new Request(input, init)),
          }));
          expect(code, err.join("\n")).toBe(0);
          answer = JSON.parse(out.join("\n"));
        }
        expect(answer.versionId).not.toBe(version.id);
        const bytes = await getStorage().read(site.id, answer.versionId, path);
        expect(Buffer.from(bytes).toString("utf8")).toBe("🙂 章 first\nneedle second");
        answers.push({ ...answer, versionId: "committed-version" });
      }
      for (const answer of answers) {
        expect(answer).toStrictEqual({ versionId: "committed-version", edits: [{ at: "source:dir/notes.txt@5" }] });
      }
    } finally {
      await client.close();
      await rm(dir, { force: true, recursive: true });
    }
  });
});

describe("retrieval read parity (C2)", () => {
  it("reads the same file range over HTTP, MCP and the CLI", async () => {
    const { site, version, token } = await fixture();
    const headers = { authorization: "Bearer " + token };
    interface Question { slug: string; file: string; offset: number; maxChars: number }
    const question: Question = { slug: site.slug, file: "dir/notes.txt", offset: 5, maxChars: 10 };
    const mcpClient = new Client({ name: "retrieval-parity-read", version: "1" });
    await mcpClient.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        return request.method === "POST" ? mcpPost(request) : mcpGet();
      },
    }));
    const api = async (input: RequestInfo | URL, init?: RequestInit) => routes.fetch(new Request(input, init));
    try {
      await expectRetrievalParity<Question>(question, {
        http: async q => routes.request(`${origin}/api/v1/artifacts/${q.slug}/text?file=${encodeURIComponent(q.file)}&offset=${q.offset}&max_chars=${q.maxChars}`, { headers }),
        mcp: async q => mcpClient.callTool({ name: "reslope_read", arguments: { slug: q.slug, file: q.file, offset: q.offset, max_chars: q.maxChars } }) as Promise<Pick<CallToolResult, "structuredContent" | "content">>,
        cli: async q => {
          const out: string[] = [];
          const code = await run(["--base", origin, "--json", "read", q.slug, "--file", q.file, "--offset", String(q.offset), "--max-chars", String(q.maxChars)], {
            out: line => out.push(line), err: () => {}, stdin: async () => "",
          }, (baseUrl) => new ReslopeClient({ baseUrl, token, fetch: api, retries: 0 }));
          expect(code).toBe(0);
          return out.join("\n");
        },
      });
      const assembledResponse = await routes.request(`${origin}/api/v1/artifacts/${site.slug}/text?max_chars=5`, { headers });
      const assembled = await assembledResponse.json();
      expect(assembled.outline).toContainEqual({ file: "dir/notes.txt", source: "file", chars: 29 });
      const outlineOut: string[] = [];
      const outlineCode = await run(["--base", origin, "--json", "outline", site.slug], {
        out: line => outlineOut.push(line), err: () => {}, stdin: async () => "",
      }, baseUrl => new ReslopeClient({ baseUrl, token, fetch: api, retries: 0 }));
      expect(outlineCode).toBe(0);
      expect(JSON.parse(outlineOut.join("\n"))).toEqual(assembled.outline);

      const grep = await (await routes.request(`${origin}/api/v1/artifacts/${site.slug}/grep?q=NEEDLE`, { headers })).json();
      const locator = grep.matches[0].at as string;
      await expectRetrievalParity(locator, {
        http: async at => routes.request(`${origin}/api/v1/artifacts/${site.slug}/text?at=${encodeURIComponent(at)}&max_chars=6`, { headers }),
        mcp: async at => CallToolResultSchema.parse(await mcpClient.callTool({
          name: "reslope_read", arguments: { slug: site.slug, at, max_chars: 6 },
        })),
        cli: async at => {
          const out: string[] = [], err: string[] = [];
          const code = await run(["--base", origin, "--json", "read", site.slug, "--at", at, "--max-chars", "6"], {
            out: line => out.push(line), err: line => err.push(line), stdin: async () => "",
          }, baseUrl => new ReslopeClient({ baseUrl, token, fetch: api, retries: 0 }));
          expect(code, err.join("\n")).toBe(0);
          return out.join("\n");
        },
      });
      const body = await (await routes.request(`${origin}/api/v1/artifacts/${site.slug}/text?file=dir%2Fnotes.txt&offset=5&max_chars=10`, { headers })).json();
      expect(body).toMatchObject({ versionId: version.id, text: "NEEDLE fir", at: "source:dir/notes.txt@5", next: "source:dir/notes.txt@15" });
    } finally {
      await mcpClient.close();
    }
  });
});
