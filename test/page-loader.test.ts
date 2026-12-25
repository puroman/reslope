import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { build, type Rolldown } from "vite";
import { beforeAll, expect, it, vi } from "vitest";
import { sha256Hex } from "../apps/web/src/sha256";

const modules = new Map<string, string>();
let bundle = "";

beforeAll(async () => {
  const output = await build({
    root: fileURLToPath(new URL("../apps/web", import.meta.url)),
    configFile: false,
    logLevel: "error",
    plugins: [{
      name: "record-modules",
      enforce: "post",
      transform(code, id) { modules.set(id, code); },
    }],
    build: {
      write: false,
      minify: false,
      lib: { entry: "src/page-loader.ts", formats: ["iife"], name: "loader" },
    },
    define: { "process.env.NODE_ENV": '"production"' },
  }) as Rolldown.RolldownOutput[];
  bundle = output[0].output[0].code;
});

/** The globals of a page on a plain `http:` address: no Node.js, no `crypto.subtle` and no `crypto.randomUUID`. */
function openPage(answers: Record<string, unknown>) {
  const requests: string[] = [];
  const page = vm.createContext({
    AbortController, AbortSignal, DOMException, Headers, Request, Response, TextEncoder, TextDecoder, URL, URLSearchParams,
    crypto: { getRandomValues: (block: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(block) },
    client: Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, async (...args: unknown[]) => {
      requests.push(name);
      return typeof answer === "function" ? answer(...args) : answer;
    }])),
  });
  vm.runInContext(bundle, page);
  const load = vm.runInContext(`loader.createPageLoader({ apiClient: client, basePath: "/team",
    publicBase: new URL("http://reslope.example.test/team"), requestLocale: () => "en" })`, page);
  return { requests, load: (path: string, ...route: string[]) => load(new Request("http://reslope.example.test/team" + path), ...route) };
}

it("needs nothing from Node.js or the web server", () => {
  const ours = [...modules].filter(([id]) => !/\/node_modules\/|^\0/.test(id))
    .map(([id, code]) => [id, ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ESNext, removeComments: true } }).outputText]);
  expect(ours.map(([id]) => id)).toContainEqual(expect.stringMatching(/\/page-loader\.ts$/));
  expect([...modules.keys()].filter(id => /^node:|__vite-browser-external|\/(entry\.server|config|metadata-response|card-image-proxy)\.tsx?$/.test(id))).toEqual([]);
  expect(ours.filter(([, code]) => /\b(process|Buffer|subtle)\b/.test(code)).map(([id]) => id)).toEqual([]);
});

it("loads the library in a page without a secure context", async () => {
  const { load, requests } = openPage({
    instance: { displayName: "Reslope", signInEnabled: true },
    feed: { sites: Array.from({ length: 40_000 }, (_, n) => ({ slug: `s${n}`, title: "One of many" })), total: 40_000, query: {}, viewer: { userId: "member", displayName: "Member", guest: false }, permissions: {},
      folders: { folders: [], assign: {} }, kindCounts: { single: 0, folder: 0, document: 0 }, counts: { all: 0, unfiled: 0, byId: {} } },
  });
  const { data } = await load("/", "home");
  expect(data).toMatchObject({ page: "home", locale: "en", canonicalUrl: "http://reslope.example.test/team" });
  expect(data.presentation).toMatchObject({ total: 40_000,
    viewer: { identityDigest: createHash("sha256").update("member").digest("hex"), name: "Member" } });
  expect(data.presentation.items, "a server that sends more than was asked for does not freeze the browser").toHaveLength(12);
  expect((await load("/?pageSize=24", "home")).data.presentation.items).toHaveLength(24);
  expect(requests.sort()).toEqual(["feed", "feed", "instance", "instance"]);
});

it("opens an artifact with a reader binding and no cookie of its own", async () => {
  const artifact = vi.fn().mockReturnValue({ slug: "plan" });
  const { load } = openPage({ instance: { displayName: "Reslope" }, artifact });
  const { data } = await load("/s/plan", "artifact", "plan");
  expect(data).toMatchObject({ page: "artifact", canonicalUrl: "http://reslope.example.test/team/s/plan",
    readerBinding: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
  expect(artifact.mock.calls[0][1]).not.toHaveProperty("credential");
});

it("hashes like Node.js at every padding length", () => {
  for (const text of [...Array.from({ length: 200 }, (_, length) => "x".repeat(length)), "Имя 🦆 \ud800"]) {
    expect(sha256Hex(text)).toBe(createHash("sha256").update(text).digest("hex"));
  }
});
