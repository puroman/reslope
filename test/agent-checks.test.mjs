import { expect, test } from "bun:test";
import ts from "typescript";
import { checkParity, operations, summary } from "../scripts/check-agent-parity.mjs";
import { comparison, missingAcceptance } from "../scripts/check-agent-acceptance-changed.mjs";
import { webExceptions } from "../scripts/web-exceptions.mjs";
import { webViolations } from "../scripts/migration/web-contracts.mjs";

const today = "2027-01-01", agent = { mcp: "reslope_find", cli: "find" };
const entry = { file: "a.json", path: "/items", method: "GET", operation: "list", agent };
const check = (...items) => checkParity(items, new Set([agent.mcp]), new Set([agent.cli]), today);
const exempt = { issue: 1, reason: "Requires browser approval", expires: today };

test("only operations count, not path parameters", () => {
  expect(operations("a.json", { "/items": { parameters: [], get: { operationId: "list", "x-agent": agent } } })).toEqual([entry]);
});

test("shared commands are fine, duplicate operations and routes fail", () => {
  const second = { ...entry, operation: "search", path: "/search" };
  expect(check(entry, second).failures).toEqual([]);
  expect(check(entry, { ...second, path: entry.path }).failures).toHaveLength(1);
  expect(check(entry, { ...second, operation: entry.operation }).failures).toHaveLength(1);
});

test("unknown commands, incomplete mappings and orphan tools fail", () => {
  for (const mapping of [undefined, {}, { cli: "find" }, { ...agent, cli: "fake" }, { ...agent, mcp: "fake" }, { ...agent, exempt }]) {
    const result = check({ ...entry, agent: mapping });
    expect(result.coverage).toBe(0);
    expect(result.failures[0]).toMatchObject({ file: "a.json", operation: "list" });
  }
  expect(check().failures[0].reason).toContain("Orphan");
});

test("exemptions require a positive issue, explanation and a real date through the end of today", () => {
  const inspect = change => check(entry, { ...entry, path: "/new", operation: "new", agent: { exempt: { ...exempt, ...change } } });
  expect(inspect({})).toMatchObject({ failures: [], coverage: 50 });
  for (const change of [{ issue: 0 }, { issue: "#1" }, { issue: 1.5 }, { reason: " " }, { expires: "2026-12-31" },
    { expires: "2027-02-29" }, { expires: "2027-2-1" }, { expires: undefined }]) expect(inspect(change).failures).toHaveLength(1);
});

test("a cookie required in every alternative needs an exemption", () => {
  const security = [{ SessionCookie: [] }, { DevelopmentAutomaticSessionCookie: [] }];
  expect(check({ ...entry, security }).failures[0].reason).toContain("Session cookie");
  for (const other of [{}, { UserBearer: [] }, { OperatorBearer: [] }, { AppBearer: [] }, { AnonymousCookie: [] }]) {
    expect(check({ ...entry, security: [...security, other] }).failures).toEqual([]);
  }
});

test("summary includes expired and day 30 but excludes day 31", () => {
  const exemptions = ["2026-12-31", "2027-01-31", "2027-02-01"].map(expires => ({ ...exempt, expires, operation: "new" }));
  const text = summary({ ...check(entry), exemptions }, today);
  expect(text).toContain("expired 2026-12-31");
  expect(text).toContain("expires 2027-01-31");
  expect(text).not.toContain("2027-02-01");
});

test("compare PR merge base, pushed range or promotion branch", () => {
  expect(comparison({ GITHUB_EVENT_NAME: "pull_request", PR_BASE_SHA: "base", PR_HEAD_SHA: "tip" })).toBe("base...tip");
  expect(comparison({ GITHUB_EVENT_NAME: "push", PUSH_BEFORE: "old" })).toBe("old..HEAD");
  expect(comparison({ GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/promote/20270102-061700" })).toBe("origin/main...HEAD");
  for (const file of ["src/lib/new.ts", "apps/api/src/routes.ts", "packages/contracts/routes/a.json"]) {
    const change = ["D", file], scenario = "test/agent-acceptance/feature.test.ts";
    expect(missingAcceptance([change, ["D", scenario]])).toBe(file);
    expect(missingAcceptance([change, ["A", scenario]])).toBeUndefined();
    expect(missingAcceptance([change, ["M", scenario]])).toBeUndefined();
  }
  expect(missingAcceptance([["M", "docs/ISSUES.md"]])).toBeUndefined();
});

test("web requests must match both the contract path and method", () => {
  const inspect = (source, file = "apps/web/src/example.tsx") => webViolations(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  for (const code of ['"use server";', 'fetch("/private")', 'fetch("/api/v1/instance", {method:"POST"})',
    'const url = "/api/internal"; window.fetch(url)', 'new XMLHttpRequest()', '<form action="/private" />',
    'location.href = "/private"', 'navigate("/internal")', '<a href="/secret" />', 'request(unknown)']) {
    expect(inspect(code).length, code).toBeGreaterThan(0);
  }
  expect(inspect('read("api/v1/private")', "packages/client/src/example.ts")).toHaveLength(1);
  expect(inspect('fetch(mountedPath(base, `/api/v1/artifacts/${slug}?v=1`))')).toEqual([]);
  expect(inspect('navigate("/account")')).toEqual([]);
});

test("web requests that no server answers are permanent exceptions and nothing beside them passes", () => {
  const inspect = code => webViolations(ts.createSourceFile("apps/web/src/example.tsx", code, ts.ScriptTarget.Latest, true));
  expect(inspect('location.assign("/api/desktop/move?artifact=a")')).toEqual([]);
  expect(inspect('location.assign("/api/desktop/other")')).toHaveLength(1);
  expect(inspect('fetch("/api/desktop/move", {method:"POST"})')).toHaveLength(1);
  const result = checkParity([entry, ...webExceptions], new Set([agent.mcp]), new Set([agent.cli]), today, { permanentLimit: webExceptions.length });
  expect(result).toMatchObject({ failures: [], coverage: 100, eligible: 1, permanentCount: webExceptions.length });
});

test("specialized MCP tools require their backing operation, except the standalone guide", () => {
  for (const [tool, operation] of [["reslope_feedback", "listAgentThreads"], ["reslope_templates", "searchArtifacts"]]) {
    const tools = new Set([agent.mcp, tool, "reslope_guide"]);
    expect(checkParity([{ ...entry, operation }], tools, new Set(["find"]), today).failures).toEqual([]);
    expect(checkParity([entry], tools, new Set(["find"]), today).failures).toMatchObject([{ operation: tool }]);
  }
});

test("missing or public security is distinct from requiring a session", () => {
  for (const security of [undefined, [], [{}]]) expect(check({ ...entry, security }).failures).toEqual([]);
  const restricted = { ...entry, path: "/approve", operation: "approve", security: [{ SessionCookie: [] }] };
  expect(check(entry, { ...restricted, agent: { exempt } }).failures).toEqual([]);
  expect(check(entry, { ...restricted, agent: { exempt: { ...exempt, issue: 0 } } }).failures).toHaveLength(1);
});

test("only additions and modifications to the acceptance harness count", () => {
  const change = ["M", "src/lib/example.ts"];
  for (const file of ["test/agent-acceptance/helpers.ts", "test/remote-mcp/session.ts"]) {
    expect(missingAcceptance([change, ["M", file]])).toBeUndefined();
    expect(missingAcceptance([change, ["D", file]])).toBe(change[1]);
  }
});

test("web transports validate their callers and reject lookalike calls", () => {
  for (const [file, code] of [
    ["packages/client/src/index.ts", 'read("private")'],
    ["packages/client/src/index.ts", 'const url = "private"; fetcher(url)'],
    ["packages/client/src/templates.ts", 'send("/private/extra")'],
    ["apps/web/src/launch-copy.ts", 'get("/private")'],
    ["apps/web/src/launch-copy.ts", 'const url = "/private"; fetch(url)'],
    ["apps/web/src/session-guard.tsx", 'checkIdentity(request, "/private")'],
    ["apps/web/src/reader.tsx", 'const send = useSameViewer(user); send("/private")'],
  ]) {
    const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    expect(webViolations(tree)[0], code).toStartWith(file + ":1 ");
  }
});

test("only the artifact host writes page data, never the web app or the shared client", () => {
  const inspect = (file, code) => webViolations(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true));
  const write = "`/api/v1/artifacts/${slug}/data/write?version_id=${version}`";
  for (const [file, code] of [
    ["apps/web/src/example.tsx", `fetch(${write}, { method: "POST" })`],
    ["apps/web/src/example.tsx", `const url = path(${write}); request(url, { method: "post", body })`],
    ["apps/web/src/example.tsx", `const send = useSameViewer(user); send(${write}, { method: "POST" })`],
    ["apps/web/src/example.tsx", 'save({ endpoint: "/api/v1/artifacts/q3/data/write" })'],
    ["packages/client/src/index.ts", 'read(`api/v1/artifacts/${slug}/data/write`, body, { method: "POST" })'],
  ]) expect(inspect(file, code), code).toEqual([expect.stringContaining("Only packages/artifact-host may write page data")]);
  expect(inspect("apps/web/src/example.tsx", 'fetch(`/api/v1/artifacts/${slug}/data/read`, { method: "POST" })')).toEqual([]);
  expect(inspect("apps/web/src/example.tsx", 'fetch(`/api/v1/artifacts/${slug}/data/personal`, { method: "POST" })')).toEqual([]);
});

const protocol = { category: "protocol", reason: "Publishes discovery metadata." };
function inspectPermanent(permanent, pin, security = []) {
  const discovery = { ...entry, path: "/discovery", operation: "discover", security, agent: { permanent } };
  return checkParity([entry, discovery], new Set([agent.mcp]), new Set([agent.cli]), today, pin);
}

test("only approved permanent categories and exactly two fields are accepted", () => {
  for (const category of ["protocol", "browser-redirect", "provider-callback", "public-asset"]) {
    expect(inspectPermanent({ ...protocol, category }, { permanentLimit: 1 }).failures).toEqual([]);
  }
  for (const value of [null, {}, { category: "protocol" }, { ...protocol, reason: " " }, { ...protocol, reason: 1 },
    { ...protocol, category: "internal" }, { ...protocol, issue: 10 }, { ...protocol, expires: today }]) {
    expect(inspectPermanent(value, { permanentLimit: 0 }).failures[0]).toMatchObject({ file: "a.json", operation: "discover" });
  }
});

test("permanent exceptions require an exact pin and leave the coverage denominator", () => {
  const result = inspectPermanent(protocol, { permanentLimit: 1 });
  expect(result).toMatchObject({ permanentCount: 1, permanentLimit: 1, covered: 1, total: 2, eligible: 1, coverage: 100,
    permanent: [{ ...protocol, operation: "discover" }], exemptions: [], failures: [] });
  expect(summary(result, today)).toContain("GET /discovery");
  for (const pin of [null, {}, { permanentLimit: 0 }, { permanentLimit: 2 }, { permanentLimit: "1" },
    { permanentLimit: -1 }, { permanentLimit: 1.5 }, { permanentLimit: 1, other: true }]) {
    expect(inspectPermanent(protocol, pin).failures).toMatchObject([{ operation: "permanentLimit" }]);
  }
});

test("permanent exceptions cannot bypass a session cookie requirement", () => {
  const result = inspectPermanent(protocol, { permanentLimit: 0 }, [{ SessionCookie: [] }]);
  expect(result.failures[0].reason).toContain("Session cookie");
  expect(result.permanentCount).toBe(0);
});

test("mobile navigation accepts only state initialized by the imported handoff and cleared with null", () => {
  const inspect = (initial, update = "null", source = "./mobile-handoff") => webViolations(ts.createSourceFile(
    "apps/web/src/open-in-app.tsx", `
      import { mobileHandoff } from "${source}";
      function Offer() {
        const [destination, setDestination] = useState(() => ${initial});
        useEffect(() => location.assign(destination), [destination]);
        return <button onClick={() => setDestination(${update})} />;
      }`, ts.ScriptTarget.Latest, true));
  const helper = url => webViolations(ts.createSourceFile("apps/web/src/mobile-handoff.ts",
    `function mobileHandoff() { return "${url}" + new URLSearchParams(); }`, ts.ScriptTarget.Latest, true));
  expect(helper("dev.reslope.app:/open?")).toEqual([]);
  expect(helper("/private?")).not.toEqual([]);
  const handoff = "mobileHandoff(new URL(location.href), server, slug, account)";
  expect(inspect(handoff)).toEqual([]);
  expect(inspect('"/private"')).not.toEqual([]);
  expect(inspect(handoff, '"/private"')).not.toEqual([]);
  expect(inspect(handoff, "null", "./other")).not.toEqual([]);
});

test("reader redirects check both destinations before an optional query string", () => {
  const inspect = (shared, own, suffix = "?") => webViolations(ts.createSourceFile(
    "apps/web/src/routes.tsx", `
      const reader = share ? "${shared}" + encodeURIComponent(share) : "${own}" + encodeURIComponent(slug);
      const next = new URLSearchParams();
      redirect(reader + (next.size ? "${suffix}" + next : ""), 307);
    `, ts.ScriptTarget.Latest, true));
  expect(inspect("/v/", "/s/")).toEqual([]);
  expect(inspect("/private/", "/s/")).not.toEqual([]);
  expect(inspect("/v/", "/private/")).not.toEqual([]);
  expect(inspect("/v/", "/s/", "/private/")).not.toEqual([]);
});
