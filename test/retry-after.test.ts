import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { __resetRateLimitForTests, checkRateLimit, RateLimitError } from "@/lib/ratelimit";
import { routes } from "../apps/api/src/http/listener";
import { home, member, type Member } from "./fixtures/agent-account";

const app = routes("", new AbortController().signal);
let ada: Member;

beforeEach(async () => {
  ada = await member();
  __resetRateLimitForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "4");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  __resetRateLimitForTests();
});

const json = (body: unknown, headers: Record<string, string> = {}) => ({ method: "POST", headers: { origin: home, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list" };
const artifact = { title: "Field notes", html: "<h1>Field notes</h1>" };
const requests: Record<string, () => RequestInit> = {
  "/api/v1/tags": () => ({ headers: ada.headers }),
  "/api/v1/search?q=notes": () => ({ headers: ada.headers }),
  "/api/v1/me/folders": () => json({ name: "Notes" }, ada.headers),
  "/api/v1/publications": () => json(artifact, ada.headers),
  "/oauth/token": () => json({ grant_type: "refresh_token" }),
  "/oauth/register": () => json({ redirect_uris: ["https://app.example.org/back"] }),
  "/oauth/decision": () => ({ method: "POST", headers: ada.headers, body: new URLSearchParams({ decision: "allow" }) }),
  "/mcp": () => json(listTools, { accept: "application/json, text/event-stream" }),
};

it.each(Object.keys(requests))("tells %s how long to wait, and that is enough", async path => {
  const send = () => app.request(home + path, requests[path]!());
  let refused = await send();
  for (let tries = 0; refused.status !== 429 && tries < 20; tries++) refused = await send();
  expect(refused.status, await refused.clone().text()).toBe(429);
  const wait = Number(refused.headers.get("retry-after"));
  expect(wait).toBeGreaterThanOrEqual(1);
  vi.setSystemTime(Date.now() + (wait - 1) * 1000);
  if (wait > 1) expect((await send()).status).toBe(429);
  vi.setSystemTime(Date.now() + 1000);
  expect((await send()).status).not.toBe(429);
});

it("counts the time that has passed", () => {
  const request = new Request(home), start = Date.now();
  const wait = (after: number) => {
    try { checkRateLimit(request, start + after, "one", 1, 4); } catch (error) { return (error as RateLimitError).retryAfter; }
  };
  expect([0, 0, 5_000, 14_200, 15_000, 15_001].map(wait)).toEqual([undefined, 15, 10, 1, undefined, 15]);
});
