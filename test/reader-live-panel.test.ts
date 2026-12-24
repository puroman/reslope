// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@reslope/ui/design";
import type { LiveConnector, LiveStatus } from "../apps/web/src/live-view";
import { ReaderLivePanel } from "../apps/web/src/reader-live-panel";

const KEY = "phx_live_secret_value_4f2a";
const HASH = "a".repeat(64);
const declaration = {
  type: "posthog", host: "us.posthog.com", project: "123456", every: "1h",
  requests: {
    paywall_by_day: { endpoint: "paywall_by_day", into: { collection: "periods", key: "date" } },
    country_breakdown: { endpoint: "country_breakdown", into: "meta/current" },
  },
} as const;

function connector(over: Partial<LiveConnector> = {}): LiveConnector {
  return {
    name: "posthog", declaration, host: "us.posthog.com", state: "needs_key", hint: null, addedBy: null, addedAt: null,
    stoppedReason: null, lastRunAt: null, lastResult: null, ...over,
  };
}
const status = (...connectors: LiveConnector[]): LiveStatus => ({ declarationHash: HASH, connectors });
const live = connector({ state: "live", hint: "4f2a", addedBy: "usr_owner", addedAt: Date.UTC(2026, 11, 7), lastRunAt: Date.now() - 12 * 60_000, lastResult: "3 documents changed" });

type Call = { method: string; url: string; body?: unknown };
let container: HTMLDivElement;
let root: Root;
let calls: Call[];
let routes: Record<string, (call: Call) => Response | Promise<Response>>;

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const empty = (status: number, headers?: HeadersInit) => new Response(null, { status, headers });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls = [];
  routes = {};
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const call = { method: init.method ?? "GET", url: input, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const route = routes[`${call.method} ${input.replace("/api/v1/artifacts/fly/connectors", "")}`];
    if (!route) throw new Error(`Unexpected ${call.method} ${input}`);
    return route(call);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

async function mount(close = vi.fn()) {
  await act(() => root.render(createElement(ConfirmProvider, null,
    createElement(ReaderLivePanel, { slug: "fly", title: "Cloud report", viewerId: "usr_owner", initialGoogleResult: null, close }))));
  await settle();
  return close;
}

function button(text: string) {
  const found = [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === text);
  if (!found) throw new Error(`Missing button: ${text}; have ${[...document.querySelectorAll("button")].map(b => b.textContent).join(", ")}`);
  return found;
}

async function click(text: string) {
  await act(async () => { button(text).click(); });
  await settle();
}

async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const text = () => container.textContent ?? "";

describe("Live panel", () => {
  it("shows refresh advice beside a short interval", async () => {
    const original = connector();
    routes["GET "] = () => json(status(
      connector({ name: "short", declaration: { ...original.declaration, every: "9m" } }),
      connector({ name: "recommended", declaration: { ...original.declaration, every: "10m" } }),
    ));
    await mount();
    const [short, recommended] = container.querySelectorAll(".reader-live-connector");
    expect(short.textContent).toContain("every 9 minutes");
    expect(short.textContent).toContain("Use 10 minutes or longer when possible");
    expect(recommended.textContent).toContain("every 10 minutes");
    expect(recommended.textContent).not.toContain("Use 10 minutes or longer when possible");
  });

  it("opens the key form for connector names that match object properties", async () => {
    routes["GET "] = () => json(status(...["constructor", "toString", "__proto__"].map(name => connector({ name }))));
    await mount();
    const inputs = [...container.querySelectorAll<HTMLInputElement>('input[type="password"]')];
    expect(inputs.map(input => [input.name, input.value])).toEqual([
      ["live-key-constructor", ""], ["live-key-toString", ""], ["live-key-__proto__", ""],
    ]);
  });

  it("shows HTTP and model settings before approving a changed declaration", async () => {
    const http = connector({ name: "status", state: "needs_approval", host: "status.example.com", declaration: {
      type: "http", host: "status.example.com", every: "1h", auth: { header: "X-Service-Key" },
      requests: { summary: { get: "/api/status", query: { scope: "daily" }, keep: ["uptime"], into: "live/status" } },
    } });
    const model = connector({ name: "report", state: "needs_approval", host: "api.openai.com", declaration: {
      type: "openai", every: "1d", requests: { summary: {
        model: "example-model", prompt: "Summarize the latest metrics.", inputs: ["live/status"], max_tokens: 120, into: "live/report",
      } },
    } });
    routes["GET "] = () => json(status(http, model));
    await mount();
    const [httpSection, modelSection] = container.querySelectorAll(".reader-live-connector");
    for (const value of ["GET /api/status?scope=daily", "uptime", "X-Service-Key"]) expect(httpSection.textContent).toContain(value);
    for (const value of ["example-model", "Summarize the latest metrics.", "live/status", "120"]) expect(modelSection.textContent).toContain(value);
    expect(calls.every(call => call.method === "GET")).toBe(true);
    const confirmHost = httpSection.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const approveHost = httpSection.querySelector<HTMLButtonElement>("button")!;
    expect(approveHost.disabled).toBe(true);
    expect(modelSection.textContent).toContain("50 calls and 200000 tokens");
    routes["POST /status/approve"] = () => empty(204);
    await act(() => confirmHost.click());
    expect(approveHost.disabled).toBe(false);
    await act(() => approveHost.click());
    await settle();
    expect(calls).toContainEqual({
      method: "POST", url: "/api/v1/artifacts/fly/connectors/status/approve",
      body: { declarationHash: HASH, confirmedHost: "status.example.com" },
    });
  });

  it("shows what will run, where answers go and who sees them before a key is saved", async () => {
    routes["GET "] = () => json(status(connector()));
    await mount();
    expect(text()).toContain("1 key needed. Until then the page shows the data it already has.");
    expect(text()).toContain("The key will be sent only to us.posthog.com.");
    expect(text()).toContain("paywall_by_day");
    expect(text()).toContain("every hour → periods");
    expect(text()).toContain("every hour → meta/current");
    expect(text()).toContain("Who will see the results");
    expect(text()).toContain("Everyone who can open this artifact");
    const input = container.querySelector<HTMLInputElement>('input[type="password"]');
    expect(input?.getAttribute("autocomplete")).toBe("off");
    expect(button("Save and test").disabled).toBe(true);
  });

  it("sends the key once, clears the field, shows only the hint and runs a test", async () => {
    let saved = false;
    let finishRun: (response: Response) => void = () => {};
    routes["GET "] = () => json(status(saved ? live : connector()));
    routes["PUT /posthog/secret"] = () => { saved = true; return empty(204); };
    routes["POST /posthog/run"] = () => new Promise(resolve => { finishRun = resolve; });
    await mount();
    const input = container.querySelector<HTMLInputElement>('input[type="password"]');
    if (!input) throw new Error("no key field");
    await type(input, KEY);
    await click("Save and test");

    expect(calls.find(call => call.method === "PUT")?.body).toEqual({ key: KEY, declarationHash: HASH });
    expect(text()).toContain("Key sealed. Running each request once…");
    expect(container.querySelector(".reader-live-connector")?.getAttribute("data-state")).toBe("testing");
    await act(async () => finishRun(empty(204)));
    await settle();

    expect(text()).toContain("Live. This artifact updates itself.");
    expect(text()).toContain("Key •••• 4f2a · added");
    expect(text()).toContain("by you · sent only to us.posthog.com");
    expect(text()).toContain("3 documents changed");
    expect(document.documentElement.outerHTML).not.toContain(KEY);
    expect([...document.querySelectorAll("input")].map(node => node.value)).not.toContain(KEY);
  });

  it("clears the field even when the server refuses the key", async () => {
    routes["GET "] = () => json(status(connector()));
    routes["PUT /posthog/secret"] = () => json({ error: "short" }, 400);
    await mount();
    const input = container.querySelector<HTMLInputElement>('input[type="password"]');
    if (!input) throw new Error("no key field");
    await type(input, KEY);
    await click("Save and test");
    expect(input.value).toBe("");
    expect(text()).toContain("The key needs at least 16 characters and no line breaks. Paste it again.");
  });

  it("reports a missing run route and the once-a-minute limit without failing", async () => {
    routes["GET "] = () => json(status(live));
    routes["POST /posthog/run"] = () => empty(429, { "retry-after": "42" });
    await mount();
    await click("Run now");
    expect(text()).toContain("Runs start at most once a minute. Try again in 42 s.");
    routes["POST /posthog/run"] = () => json({ error: "not found" }, 404);
    await click("Run now");
    expect(text()).toContain("Run now is not available on this server yet.");
    expect(text()).toContain("Live. This artifact updates itself.");
  });

  it("replaces a key from the live state and removes one after confirmation", async () => {
    let removed = false;
    routes["GET "] = () => json(status(removed ? connector() : live));
    routes["DELETE /posthog/secret"] = () => { removed = true; return empty(204); };
    await mount();
    await click("Replace key");
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
    await click("Cancel");
    expect(container.querySelector('input[type="password"]')).toBeNull();

    await click("Remove key");
    expect(document.body.textContent).toContain("Remove the PostHog key?");
    const confirmButton = [...document.querySelectorAll<HTMLButtonElement>("[role=alertdialog] button, [role=dialog] button")]
      .find(node => node.textContent?.trim() === "Remove key");
    await act(async () => { confirmButton?.click(); });
    await settle();
    expect(calls.some(call => call.method === "DELETE")).toBe(true);
    expect(text()).toContain("1 key needed.");
  });

  it("approves a changed connector with the reviewed hash and runs it", async () => {
    let approved = false;
    routes["GET "] = () => json(status(approved ? live : connector({ ...live, state: "needs_approval" })));
    routes["POST /posthog/approve"] = () => { approved = true; return empty(204); };
    routes["POST /posthog/run"] = () => empty(204);
    const close = await mount();
    expect(text()).toContain("Stopped. A new version changed what your key runs.");
    expect(text()).toContain("It will now run:");
    expect(text()).toContain("Nothing runs until you decide.");
    await click("Not now");
    expect(close).toHaveBeenCalled();
    await click("Approve and run");
    expect(calls.find(call => call.url.endsWith("/approve"))?.body).toEqual({ declarationHash: HASH });
    expect(calls.some(call => call.url.endsWith("/run"))).toBe(true);
    expect(text()).toContain("Live. This artifact updates itself.");
  });

  it("forgets a key that was typed and then cancelled", async () => {
    routes["GET "] = () => json(status(live));
    await mount();
    await click("Replace key");
    await type(container.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await click("Cancel");
    await click("Replace key");
    expect(container.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("");
  });

  it.each(["secret", "approve"])("says so when the state cannot be read after %s", async route => {
    let changed = false;
    routes["GET "] = () => changed ? empty(503) : json(status(connector(route === "approve" ? { ...live, state: "needs_approval" } : {})));
    routes[route === "secret" ? "PUT /posthog/secret" : "POST /posthog/approve"] = () => { changed = true; return empty(204); };
    await mount();
    if (route === "secret") await type(container.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await click(route === "secret" ? "Save and test" : "Approve and run");
    expect(text()).toContain("Could not load the Live status.");
    expect(calls.some(call => call.url.endsWith("/run"))).toBe(false);
  });

  it("follows only the provider's own sign-in page", async () => {
    const google = connector({ name: "docs", host: "docs.googleapis.com", declaration: { type: "google_docs", every: "1h", requests: { plan: { documentId: "doc", into: "docs/plan" } } } });
    routes["GET "] = () => json(status(google));
    routes["POST /docs/google"] = () => json({ authorizationUrl: "https://accounts.google.com.example/o/oauth2/v2/auth" });
    await mount();
    await click("Connect Google");
    expect(text()).toContain("Could not connect Google. Try again.");
  });

  it("explains a stopped connector and offers a new key", async () => {
    routes["GET "] = () => json(status({ ...live, state: "stopped", stoppedReason: "PostHog refused the key (401)" }));
    await mount();
    expect(text()).toContain("PostHog refused the key (401)");
    expect(text()).toMatch(/Stopped at .+\. The page shows the data it already has\./);
    await click("Replace key");
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("says Live is unavailable when the routes answer 404", async () => {
    routes["GET "] = () => json({ error: "site not found" }, 404);
    await mount();
    expect(text()).toContain("Live is unavailable for this artifact.");
  });
});

describe("Live panel run failures", () => {
  it("refreshes the state when the provider refuses the key during Run now", async () => {
    let refused = false;
    routes["GET "] = () => json(status(refused ? { ...live, state: "stopped", stoppedReason: "Provider refused the connector key." } : live));
    routes["POST /posthog/run"] = () => { refused = true; return json({ error: "Provider refused the connector key.", code: "key_refused" }, 502); };
    await mount();
    await click("Run now");
    expect(text()).toContain("The run did not complete. Check the state above and try again.");
    expect(text()).toContain("Provider refused the connector key.");
    expect(container.querySelector(".reader-live-connector")?.getAttribute("data-state")).toBe("stopped");
  });
});
