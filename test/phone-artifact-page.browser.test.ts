import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import sharp from "sharp";
import { launch, type Browser, type BrowserContext, type Frame } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { revokeBrowserSessions } from "@/lib/db-accounts";
import { getSiteBySlug } from "@/lib/db-sites";
import { mintSession } from "@/lib/session";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { closeSiteEventsForTests, notifySiteVersion } from "@/lib/site-events";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { createConnections, memoryStores } from "@reslope/connections";
import { createRequests, RequestError, type SessionCookie } from "@reslope/connections/requests";
import { createSignIn, type Send as SignInSend } from "@reslope/connections/sign-in";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import type { PreviewAddress } from "@reslope/contracts/browser";
import { listenBun } from "../apps/api/src/http/bun";
import { openBridge, pageAround } from "../apps/mobile/src/artifact-bridge";
import { askPage, followPlaces, inRoom, marking, type PageAnswer, type PageQuestion, type Places } from "../apps/mobile/src/page-comments";
import { member, separateAccounts, type Member } from "./fixtures/agent-account";
import { pageFetch } from "./fixtures/csrf";
import { apps, base, callback, moveTo } from "./fixtures/oauth-app";
import daily from "./fixtures/live/posthog-daily.json";
import { putUserSiteRole } from "./site-role";

const markLook = { line: "teal", fill: "aqua", corner: 4 };

// The page that the phone app ships, the app's side of its bridge and the real API. Only the web view is another one.
const votes = `<!doctype html><html><head><style>body{margin:0;background:rgb(240, 253, 244)}</style></head><body><h1>Votes</h1><input id="name">
<a id="out" href="https://news.example.test/a">News</a><a id="other" href="/team/s/other">Other</a><a id="more" href="more.html">More</a><a id="notes" href="notes.txt">Notes</a><a id="dead" href="none.html">Dead</a>
<a id="settings" href="/team/settings">Settings</a><a id="tel" href="tel:123">Call</a><a id="mail" href="mailto:a@example.test">Mail</a><a id="app" href="intent://a#Intent;scheme=b;end">App</a>
<form action="https://evil.test/" method="post"><button id="form">Send</button></form><output></output>
<div style="height:3000px"></div><script>
  const out = document.querySelector("output");
  (async () => {
    const db = await reslope.use("db"), user = await reslope.use("user");
    if (!db) { out.textContent = "no data"; return; }
    window.db = db; window.user = user;
    db.collection("votes").onSnapshot(all => { out.textContent = all.docs.map(doc => doc.id + "=" + doc.data().yes).sort().join(); }, error => { out.textContent = "ended " + error.code; });
  })();
</script></body></html>`;
/** Does nothing by itself, so its code can speak to the page around it in its own words. */
const quiet = "<!doctype html><html><head></head><body><h1>Quiet</h1></body></html>";
/** What the page around the artifact has, and the artifact should not. */
type Around = Window & { ReactNativeWebView?: { postMessage(text: string): void }; artifactPage: unknown; toApp(text: string): void };
type Artifact = Window & { db: { doc(path: string): { set(data: object): Promise<void>; get(): Promise<{ data(): unknown }> } }; user: { me(): Promise<{ id: string }>; id(): Promise<string | null>; name(): Promise<string> }; reslope: { use(name: string): Promise<Record<string, (...input: unknown[]) => Promise<unknown>> | null> } };

describe.skipIf(!process.env.E2E_CHROME)("The phone app's page around an artifact", () => {
  let server: ReturnType<typeof listenBun>, browser: Browser;
  const phones: { phone: BrowserContext; close: () => void }[] = [];
  separateAccounts();
  apps();
  beforeAll(async () => {
    server = listenBun("127.0.0.1", 0, "/team", api => request =>
      new URL(request.url).pathname === "/team/page" ? new Response(pageAround(`${server.origin}/team`), { headers: { "content-type": "text/html" } }) : api(request));
    browser = await launch({ executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
  }, 30_000);
  beforeEach(() => moveTo(`${server.origin}/team`));
  afterEach(async () => {
    await Promise.all(phones.splice(0).map(async ({ phone, close }) => { close(); await phone.close(); }));
    await closeSiteEventsForTests();
  });
  afterAll(async () => { await browser?.close(); await server?.close(); });

  const pause = (ms = 300) => new Promise(resolve => setTimeout(resolve, ms));
  const asOwner = pageFetch("/team");
  async function publish(owner: Member, html = votes, more: CapabilityDeclaration = {}) {
    const reply = await asOwner(`${base()}/api/v1/artifacts`, { method: "POST", headers: { ...owner.headers, "content-type": "application/json" }, body: JSON.stringify({
      title: "Trip", mode: "folder", capabilities: { db: {}, user: { scopes: ["profile"] }, ...more }, files: [{ path: "index.html", content: html }, { path: "more.html", content: "<!doctype html><html><head></head><body><h1>More</h1></body></html>" }, { path: "notes.txt", content: "Some notes" }],
    }) });
    expect(reply.status, await reply.clone().text()).toBeLessThan(300);
    return (await reply.json()).slug as string;
  }
  type Fetch = (address: string, init?: RequestInit) => Promise<Response>;
  /** The requests of somebody who is signed in to the app, with the app's own code for its session. */
  async function app(user: Member) {
    const connections = createConnections(memoryStores()), kept = new Map<string, SessionCookie>(), send: SignInSend = (url, init) => fetch(url, init);
    const signIn = createSignIn({ connections, platform: { send, randomBytes: length => new Uint8Array(randomBytes(length)), sha256: async bytes => new Uint8Array(await webcrypto.subtle.digest("SHA-256", bytes)) } });
    const attempt = await signIn.start({ baseUrl: base(), redirectUri: "http://127.0.0.1:4777/signed-in" }), done = await attempt.finish((await callback(user, new URL(attempt.address).searchParams)).href);
    if (!done.ok) throw new Error(`Sign-in failed: ${done.reason}`);
    return createRequests({ connections, signIn, network: { send: (_id, url, init) => fetch(url, init), cookies: {
      read: async id => kept.get(id) ?? null, write: async (id, cookie) => { kept.set(id, cookie); }, remove: async id => { kept.delete(id); },
    } } }).fetchFor(done.value.connection.id) as Fetch;
  }
  const endSessions = (user: Member) => rbacQuery("UPDATE sessions SET revoked_at=$1 WHERE user_id=$2 AND grant_id IS NOT NULL", [Date.now(), user.id]);
  /** Whether each session of the app has ended, the oldest first. */
  const sessions = async (user: Member) => (await rbacQuery("SELECT revoked_at FROM sessions WHERE user_id=$1 AND grant_id IS NOT NULL ORDER BY created_at", [user.id])).map(row => row.revoked_at !== null);
  const browserOf = (user: Member): Fetch => (address, init) => asOwner(address, { ...init, headers: { ...init?.headers as Record<string, string>, ...user.headers, [ACCOUNT_HEADER]: user.id } });
  async function addressOf(user: Member, slug: string, query = "", send = browserOf(user)): Promise<PreviewAddress> {
    const reply = await send(`${base()}/api/v1/artifacts/${slug}/preview-address${query}`);
    expect(reply.status).toBe(200);
    return reply.json();
  }

  /** What the app does with an artifact, with Chrome in place of the phone's web view. */
  async function open(user: Member, slug: string, { part = "", as = browserOf(user) } = {}) {
    // With a window for each. Of two tabs in one window Chrome hides the first, and a hidden page rests.
    const phone = await browser.createBrowserContext(), page = await phone.newPage(), given = await addressOf(user, slug, "", as), address = { ...given, url: given.url + part };
    const composes: unknown[][] = [], saves: string[] = [], files = new Map<string, Buffer[]>(), asked: string[] = [], links: string[] = [], said: string[] = [], heard: string[] = [], empty: ("left" | "here")[] = [], offers: string[] = [];
    let cut = new AbortController(), held: string[] | undefined;
    const words: unknown[] = [];
    let asking: Pick<ReturnType<typeof askPage>, "hear"> | undefined;
    let shown = 0, late = 0, published = 0, now = 0, peak = 0;
    const bridge = openBridge({
      baseUrl: base(), slug, address, nonce: randomUUID(), onLink: link => { links.push(link); }, onCompose: (...place) => { composes.push(place); return composes.length < 3; }, onComments: said => { words.push(said); asking?.hear(said); }, onPublish: () => { published++; }, onFile: path => { offers.push(path); },
      async onSave(name, size, signal) {
        const parts: Buffer[] = [];
        saves.push(`${name} ${size}`);
        signal.addEventListener("abort", () => { saves.push(`stopped ${name}`); });
        if (name === "slow.txt") return new Promise(() => {});
        return name === "no.txt" ? undefined : { add: part => { parts.push(Buffer.from(part, "base64")); }, keep: async () => { files.set(name, parts); return name !== "closed.txt"; }, drop() {} };
      }, onShow: () => { shown++; }, onLate: () => { late++; }, onEmpty: left => { empty.push(left ? "left" : "here"); },
      run: script => { heard.push(script); void page.evaluate(script).catch(() => {}); },
      async send(to, init = {}) {
        asked.push(`${init.method} ${String(to).replace(base(), "")}`);
        peak = Math.max(peak, ++now);
        const signal = AbortSignal.any([init.signal!, cut.signal]);
        try { return await as(String(to), { ...init, signal }); } finally { now--; }
      },
    });
    phones.push({ phone, close: bridge.close });
    await page.setViewport({ width: 390, height: 700 });
    // Without this Chrome takes the one of the computer.
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await page.exposeFunction("toApp", (text: string) => { said.push(text); if (held) held.push(text); else bridge.hear(text); });
    await page.evaluateOnNewDocument(() => { const around = window as unknown as Around; if (window === top) around.ReactNativeWebView = { postMessage: text => { around.toApp(text); } }; });
    await page.goto(`${base()}/page`);
    bridge.start();
    await vi.waitFor(() => { expect(shown + late).toBe(1); }, 10_000);
    const frame = () => page.frames().find(each => each !== page.mainFrame())!;
    const reads = (text: string) => vi.waitFor(async () => { expect(await frame().$eval("output", node => node.textContent)).toBe(text); }, 10_000);
    /** Does what leads the frame to another page, and waits until that has loaded. Only then is there anything to look at. The page keeps some loads to itself, so this hears them first. */
    const loads = async (go: () => Promise<unknown>) => {
      const next = await page.evaluateHandle(() => { const loaded = new Promise(done => { document.addEventListener("load", done, { once: true, capture: true }); }); return { loaded }; });
      await go();
      await next.evaluate(async ({ loaded }) => { await loaded; });
    };
    /** What the app does for a new comment on a place, or to go to one. Gives how it ends. */
    const question = (what: PageQuestion) => {
      const answers: PageAnswer[] = [], { close, hear } = asking = askPage(what, { newId: randomUUID, post: command => bridge.comments(command), tapped: () => true, mark: place => { void page.evaluate(marking(markLook, place, true)); }, answer: said => { answers.push(said); } });
      return { answers, hear, close() { asking = undefined; close(); bridge.comments(null); } };
    };
    /** As `usePins` in the app does it, without its pause. */
    const follow = (places: Parameters<ReturnType<typeof followPlaces>["tell"]>[0]) => {
      const all: (Places | undefined)[] = [];
      let ended = 0;
      const { close, hear, tell } = asking = followPlaces({ newId: randomUUID, patient: true, post: command => bridge.comments(command, true), show: now => { all.push(now); }, end: () => { ended++; } });
      tell(places);
      return { all, ended: () => ended, close() { asking = undefined; close(); bridge.comments(null); }, /** The names of those in the window and how far down it they are. */ now: () => all.at(-1) && Object.fromEntries(inRoom(all.at(-1)!, { width: 390, height: 700 }, 0).filter(({ seen }) => seen).map(({ threadId, y }) => [threadId, Math.round(y)])), hear };
    };
    return { page, bridge, question, follow, words, address, composes, offers, saves, files, asked, links, said, empty, frame, reads, loads, peak: () => peak, shown: () => shown, published: () => published, late: () => late,
      greeted: () => heard.filter(script => script.includes('"event":"hello"')).length,
      /** What the page says is under way until `arrive`. */
      hold: () => held = [], arrive: () => { const late = held!; held = undefined; late.forEach(bridge.hear); },
      /** The connection breaks off, with all that is under way. */
      cut: () => { cut.abort(); cut = new AbortController(); } };
  }
  const vote = (frame: Frame, path: string, yes: boolean) => frame.evaluate((path, yes) => (window as unknown as Artifact).db.doc(path).set({ yes }), path, yes);
  /** Publishes from the page: the new version, or why there is none. */
  const next = (where: () => Frame, content: unknown) => where().evaluate(async content => {
    const artifact = (await (window as unknown as Artifact).reslope.use("artifact"))!;
    return artifact.publish!(content).then(done => (done as { versionId: string }).versionId, (error: { code: string }) => `refused ${error.code}`);
  }, content);

  it("shows on one phone what another one writes", async () => {
    const [owner, guest] = [await member(server.origin), await member(server.origin)], slug = await publish(owner);
    await putUserSiteRole(rbacQuery, (await getSiteBySlug(slug))!.id, guest.id, "editor", null);
    const [mine, theirs] = [await open(owner, slug), await open(guest, slug)];
    await Promise.all([mine.reads(""), theirs.reads("")]);
    await vote(mine.frame(), "votes/one", true);
    await Promise.all([mine.reads("one=true"), theirs.reads("one=true")]);
    await vote(theirs.frame(), "votes/two", false);
    await Promise.all([mine.reads("one=true,two=false"), theirs.reads("one=true,two=false")]);
    const [me, them] = await Promise.all([mine, theirs].map(({ frame }) => frame().evaluate(async () => (await (window as unknown as Artifact).user.me()).id)));
    expect(me).toBeTruthy();
    expect(them).not.toBe(me);
  });

  it("lets the person choose a place while the app asks for one, and the artifact cannot say a word before and after", async () => {
    const owner = await member(server.origin), slug = await publish(owner), { page, frame, reads, question, words, links } = await open(owner, slug);
    await reads("");
    const speak = () => frame().evaluate(() => { parent.postMessage({ protocol: "artifact-comments", event: { type: "ready" } }, "*"); });
    await speak();
    const link = (await (await frame().$("#out"))!.boundingBox())!, tap = () => page.mouse.click(link.x + 4, link.y + 4);
    const { answers, close } = question({});
    await vi.waitFor(async () => { expect(await frame().$eval("html", root => root.hasAttribute("data-artifact-comment-select"))).toBe(true); });
    expect(words.length).toBeGreaterThan(0);
    // Nothing longer than the script can say.
    const sizes = () => words.flat().flatMap(word => (word as { size?: number } | null)?.size ?? []);
    await frame().evaluate(() => { for (const size of [40_000, 20_000_000, 10]) parent.postMessage({ protocol: "artifact-comments", size, text: "x".repeat(size) }, "*"); });
    await vi.waitFor(() => { expect(sizes()).toEqual([10]); });
    await tap();
    await vi.waitFor(async () => { expect(await page.$eval("#reslope-mark", mark => mark.getBoundingClientRect().left)).toBeCloseTo(link.x, -1); });
    await vi.waitFor(() => { expect(answers).toMatchObject([{ place: { kind: "html", filePath: "index.html", quote: { exact: "News" } } }]); });
    expect(links).toEqual([]);
    close();
    await pause();
    words.length = 0;
    await speak();
    await pause();
    expect(words).toEqual([]);
    await tap();
    await vi.waitFor(() => { expect(links).toEqual(["https://news.example.test/a"]); });
    // Another page of the artifact ends the question.
    const next = question({});
    await vi.waitFor(async () => { expect(await frame().$eval("html", root => root.hasAttribute("data-artifact-comment-select"))).toBe(true); });
    await frame().evaluate(() => { location.href = "more.html"; });
    await vi.waitFor(() => { expect(next.answers).toEqual([{ ended: "by the page" }]); });
    next.close();
  });

  it("runs a connector whose data then comes to the page, and says why another run does not start", async () => {
    vi.stubEnv("RESLOPE_SECRET_KEYS", `active:${"38".repeat(32)}`);
    let status = 200;
    __setSafeFetchTransportForTests({ lookup: async () => [{ address: "8.8.8.8" }], fetch: async () => Response.json(daily, { status }) });
    const now = vi.spyOn(Date, "now"), pass = (time: number) => { const at = Date.now() + time; now.mockReturnValue(at); };
    try {
      const source = { type: "posthog", host: "us.posthog.com", project: "123", every: "1h", requests: { daily: { endpoint: "daily", into: { collection: "votes", key: "date" } } } } as const;
      const owner = await member(server.origin), slug = await publish(owner, votes.replace("doc.data().yes", "typeof doc.data().fetchedAt"), { artifact: {}, connectors: { stats: source } });
      const phone = await app(owner), { frame, reads, asked } = await open(owner, slug, { as: phone });
      const uses = (name: string, call: string, input?: string) => frame().evaluate(async (name, call, input) => {
        const used = await (window as unknown as Artifact).reslope.use(name);
        return used && used[call]!(input).catch((error: { code: string }) => error.code);
      }, name, call, input);
      await reads("");
      expect(await uses("connectors", "run", "stats")).toBe("needs_key");
      const at = `${base()}/api/v1/artifacts/${slug}/connectors`, { declarationHash } = await (await browserOf(owner)(at)).json();
      expect((await browserOf(owner)(`${at}/stats/secret`, { method: "PUT", headers: { origin: server.origin, "content-type": "application/json" }, body: JSON.stringify({ key: "fixture-posthog-key-abcd", declarationHash }) })).status).toBe(204);
      expect(await uses("connectors", "run", "stats")).toMatchObject({ code: "ok" });
      await reads(daily.results.map(([date]) => `${date}=string`).sort().join());
      expect(await uses("connectors", "status")).toMatchObject({ connectors: [{ name: "stats", lastResult: "ok", lastTrigger: "page" }] });
      expect(await uses("connectors", "run", "stats")).toBe("rate_limited");
      pass(61_000);
      status = 401;
      expect(await uses("connectors", "run", "stats")).toBe("key_refused");
      expect(asked.filter(each => each.includes("/runtime")).length).toBeGreaterThan(0);
      // What the artifact did not declare, or nobody knows, is not there and says so at once.
      for (const name of ["comments", "something-new"]) expect(await uses(name, "none")).toBeNull();
      expect(await uses("artifact", "metadata")).toMatchObject({ title: "Trip" });
    } finally {
      now.mockRestore();
      __setSafeFetchTransportForTests(null);
      vi.unstubAllEnvs();
    }
  });

  it("asks the app for a comment about a place in the page that is shown, and says whether that opened", async () => {
    const owner = await member(server.origin), slug = await publish(owner, votes, { comments: "composer_only" }), { frame, reads, loads, composes, asked } = await open(owner, slug, { as: await app(owner) });
    await reads("");
    const asks = (on?: string) => frame().evaluate(async on => {
      const comments = (await (window as unknown as Artifact).reslope.use("comments"))!, target = on && await comments.anchorFor!(on);
      return comments.openComposer!(...on ? [target] : []).then(() => "open", (error: { code: string }) => error.code);
    }, on);
    expect(await asks("h1")).toBe("open");
    await loads(() => frame().click("#more"));
    await vi.waitFor(async () => { expect(await frame().$eval("h1", node => node.textContent)).toBe("More"); });
    expect(await asks()).toBe("open");
    expect(await asks()).toBe("unavailable");
    expect(composes).toMatchObject([["index.html", { kind: "html", quote: { exact: "Votes" }, viewport: { width: 390 } }], ["more.html", undefined], ["more.html", undefined]]);
    expect(composes[0][1]).not.toHaveProperty("filePath");
    expect(asked.filter(each => each.includes("comment"))).toEqual([]);
  });

  it("hands the app a file in parts once the person agreed, and tells the artifact what became of it", async () => {
    const owner = await member(server.origin), slug = await publish(owner, votes, { downloads: true }), { frame, reads, saves, files, said } = await open(owner, slug, { as: await app(owner) });
    await reads("");
    const saved = (filename: string, size: number) => frame().evaluate(async (filename, size) => {
      const downloads = (await (window as unknown as Artifact).reslope.use("downloads"))!, data = new Uint8Array(size).map((_, at) => at * 7 % 251);
      return downloads.save!({ filename, data }).then(done => (done as { status: string }).status, (error: { code: string }) => error.code);
    }, filename, size);
    const large = 10 * 1024 * 1024, part = 192 * 1024;
    expect(await saved("votes.csv", large)).toBe("saved");
    const parts = files.get("votes.csv")!, whole = Buffer.concat(parts);
    expect([parts.length, parts[0].length, whole.length]).toEqual([Math.ceil(large / part), part, large]);
    expect(whole.equals(Buffer.from(new Uint8Array(large).map((_, at) => at * 7 % 251)))).toBe(true);
    expect(Math.max(...said.map(text => text.length))).toBeLessThan(264 * 1024);
    expect(await saved("empty.txt", 0)).toBe("saved");
    expect(await saved("no.txt", 5)).toBe("declined");
    expect(await saved("closed.txt", 5)).toBe("declined");
    expect(await saved("../a.txt", 5)).toBe("bad_request");
    expect(await saved("a.exe", 5)).toBe("rejected_extension");
    expect(await saved("large.txt", large + 1)).toBe("bad_request");
    expect(saves).toEqual([`votes.csv ${large}`, "empty.txt 0", "no.txt 5", "closed.txt 5"]);
    // The question goes with the page that asked it.
    void saved("slow.txt", 5).catch(() => {});
    await vi.waitFor(() => { expect(saves.at(-1)).toBe("slow.txt 5"); });
    expect(await saved("more.txt", 5)).toBe("rate_limited");
    await frame().click("#more");
    await vi.waitFor(() => { expect(saves.at(-1)).toBe("stopped slow.txt"); });
  });

  it("tells the app which file of an uploaded folder a link offers, and the server sends just that one", async () => {
    const owner = await member(server.origin), send = await app(owner), csv = "city,days\nOslo,3\n";
    const ask = async (method: string, path: string, body: string) => {
      const reply = await asOwner(`${base()}/api/v1/uploads${path}`, { method, headers: { ...owner.headers, "content-type": "application/json" }, body });
      expect(reply.status, await reply.clone().text()).toBeLessThan(300);
      return reply.json();
    };
    const { versionId } = await ask("POST", "", JSON.stringify({ title: "Trip", package: { source: "folder" } }));
    for (const [name, text] of [["index.html", `<!doctype html><html><head></head><body><h1>Trip</h1><a id="offer" href="data/all%20days.csv" download>Days</a></body></html>`], ["data/all%20days.csv", csv]]) await ask("PUT", `/${versionId}/files/${name}`, text);
    const { slug } = await ask("POST", `/${versionId}/commit`, JSON.stringify({ capabilities: { db: {} } }));
    const { frame, page, offers, address, asked } = await open(owner, slug, { as: send }), here = frame().url(), before = asked.length;
    await frame().click("#offer");
    await vi.waitFor(() => { expect(offers).toEqual(["data/all days.csv"]); });
    await frame().evaluate(() => { for (const path of [".env", "../a", 1, null]) parent.postMessage({ type: "artifact:file-download", path }, "*"); });
    await pause();
    expect([offers.length, asked.length - before, frame().url(), page.url()]).toEqual([1, 0, here, `${base()}/page`]);
    const sent = await send(`${base()}/api/v1/artifacts/${slug}/download?version=${address.versionId}&file=${encodeURIComponent(offers[0])}`);
    expect([sent.status, sent.headers.get("content-type"), sent.headers.get("content-disposition"), await sent.text()])
      .toEqual([200, "application/octet-stream", "attachment; filename*=UTF-8''all%20days.csv", csv]);
  });

  it("publishes the next version for who may edit, stays with its own, and hears why another one is refused", async () => {
    const [owner, guest] = [await member(server.origin), await member(server.origin)], slug = await publish(owner, votes, { artifact: {} });
    await putUserSiteRole(rbacQuery, (await getSiteBySlug(slug))!.id, guest.id, "viewer", null);
    const send = await app(owner), busy: Fetch = (address, init) => tooMany && address.includes("/publish") ? Promise.reject(new RequestError({ ok: false, reason: "busy", retryAfter: 9 }, true)) : send(address, init);
    let tooMany = true;
    const { page, frame, reads, published, asked } = await open(owner, slug, { as: busy }), theirs = await open(guest, slug, { as: await app(guest) });
    await reads("");
    await theirs.reads("");
    expect(await next(frame, "<h1>Mine</h1>")).toBe("refused resource_exhausted");
    tooMany = false;
    expect(await next(theirs.frame, "<h1>Theirs</h1>")).toBe("refused not_writer");
    expect(await next(frame, "a".repeat(10 * 1024 * 1024))).toBe("refused quota_exceeded");
    expect(await next(frame, "é".repeat(6 * 1024 * 1024))).toBe("refused quota_exceeded");
    expect(await next(frame, [{ path: "more.html", content: "New", ifMatch: "0".repeat(64) }])).toBe("refused conflict");
    const at = page.url(), long = `<!doctype html><html><head></head><body><h1>${"é".repeat(500 * 1024)}</h1></body></html>`, id = await next(frame, [{ path: "more.html", content: long }]);
    const { versionId, url } = await addressOf(owner, slug), file = (path: string) => fetch(url + path).then(reply => reply.text());
    expect(versionId).toBe(id);
    expect(await file("more.html")).toContain("é".repeat(500 * 1024));
    expect(await file("index.html")).toContain("Votes");
    // The version on the screen goes on with its data, and is no longer the one to publish from.
    await vote(frame(), "votes/one", true);
    await reads("one=true");
    expect(await next(frame, "<h1>Again</h1>")).toBe("refused conflict");
    expect((await addressOf(owner, slug)).versionId).toBe(id);
    expect([page.url(), published(), theirs.published(), asked.filter(each => each.includes("/publish")).length]).toEqual([at, 4, 1, 4]);
  });

  it("publishes a page that sends its own HTML from a dark phone, without that phone's theme, and again from the version that this made", async () => {
    const owner = await member(server.origin), slug = await publish(owner, votes, { artifact: {} }), as = await app(owner), made = [(await addressOf(owner, slug)).versionId];
    const stored = async () => (await fetch((await addressOf(owner, slug)).url)).text(), added = async () => (await stored()).split("data-artifact-").length, before = await added();
    for (const count of [1, 2]) {
      const { page, frame, reads } = await open(owner, slug, { as });
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
      await frame().waitForFunction(() => "db" in window && document.documentElement.dataset.theme === "dark");
      await vote(frame(), `votes/${count}`, true);
      await reads(count === 1 ? "1=true" : "1=true,2=true");
      made.push(await next(frame, `<!doctype html>${await frame().evaluate(() => document.documentElement.outerHTML)}`));
      expect((await addressOf(owner, slug)).versionId).toBe(made.at(-1));
      expect(await added()).toBe(before);
      expect(await stored()).not.toMatch(/<html[^>]*data-theme/);
    }
    expect(new Set(made).size).toBe(3);
  });

  it("asks for no comment once the page that wanted it is gone", async () => {
    const owner = await member(server.origin), slug = await publish(owner, votes, { comments: "composer_only" }), { page, frame, reads, loads, composes } = await open(owner, slug, { as: await app(owner) });
    await reads("");
    // The word about the file comes when the test says so.
    await page.evaluate(() => {
      const slow = window as unknown as { held?: MessageEvent };
      window.addEventListener("message", event => {
        if (event.data?.event?.type !== "ready" || !event.isTrusted) return;
        event.stopImmediatePropagation();
        slow.held = event;
      }, true);
    });
    const asks = async (then: () => Promise<unknown>) => {
      await page.evaluate(() => { delete (window as unknown as { held?: MessageEvent }).held; });
      await frame().evaluate(() => { void (window as unknown as Artifact).reslope.use("comments").then(comments => comments!.openComposer!()).catch(() => {}); });
      await page.waitForFunction(() => "held" in window);
      await then();
      await page.evaluate(() => { const { data } = (window as unknown as { held: MessageEvent }).held; window.dispatchEvent(new MessageEvent("message", { source: document.querySelector("iframe")!.contentWindow, data })); });
      await pause(100);
    };
    await asks(async () => {
      await loads(() => frame().click("#more"));
      await vi.waitFor(async () => { expect(await frame().$eval("h1", node => node.textContent)).toBe("More"); });
      await pause();
    });
    expect(composes).toEqual([]);
    await asks(async () => {});
    expect(composes).toEqual([["more.html", undefined]]);
  });

  it("follows the data again after the connection broke off", async () => {
    const [owner, guest] = [await member(server.origin), await member(server.origin)], slug = await publish(owner);
    await putUserSiteRole(rbacQuery, (await getSiteBySlug(slug))!.id, guest.id, "editor", null);
    const [mine, theirs] = [await open(owner, slug), await open(guest, slug)];
    await Promise.all([mine.reads(""), theirs.reads("")]);
    await vi.waitFor(() => { expect(theirs.greeted()).toBe(1); }, 5000);
    theirs.cut();
    // The host waits about 5 seconds before it asks again, and looks by itself only every 30.
    await vi.waitFor(() => { expect(theirs.greeted()).toBe(2); }, 12_000);
    const written = Date.now();
    await vote(mine.frame(), "votes/one", true);
    await theirs.reads("one=true");
    expect(Date.now() - written).toBeLessThan(5000);
  }, 30_000);

  it("reads and writes with the app's own session, also after that was renewed while the page is open", async () => {
    const owner = await member(server.origin), slug = await publish(owner), { frame, reads } = await open(owner, slug, { as: await app(owner) });
    await reads("");
    await vote(frame(), "votes/one", true);
    await reads("one=true");
    await endSessions(owner);
    // The app opens another session with this request.
    await vote(frame(), "votes/two", true);
    await reads("one=true,two=true");
    expect(await sessions(owner)).toEqual([true, false]);
  });

  it("tells the artifact who is looking, the same after each renewal and when it is opened again", async () => {
    const [owner, guest] = [await member(server.origin), await member(server.origin)], slug = await publish(owner);
    await putUserSiteRole(rbacQuery, (await getSiteBySlug(slug))!.id, guest.id, "viewer", null);
    for (const [user, name] of [[owner, "Ada Lake"], [guest, "Ben Hill"]] as const) await rbacQuery("UPDATE users SET display_name=$1 WHERE id=$2", [name, user.id]);
    const who = async ({ frame, reads }: Awaited<ReturnType<typeof open>>) => {
      await reads("");
      return frame().evaluate(async () => { const { user } = window as unknown as Artifact; return [await user.name(), await user.id()]; });
    };
    const as = await app(owner), phone = await open(owner, slug, { as }), [name, id] = await who(phone);
    expect([name, typeof id]).toEqual(["Ada Lake", "string"]);
    // The account's own ID stays with the app.
    expect(id).not.toBe(owner.id);
    await endSessions(owner);
    expect(await who(phone)).toEqual([name, id]);
    expect(await sessions(owner)).toEqual([true, false]);
    expect(phone.bridge.renew(await addressOf(owner, slug, `?v=${phone.address.versionId}&binding=${phone.address.binding}`, as))).toBe(true);
    await pause(100);
    expect(await who(phone)).toEqual([name, id]);
    expect(await who(await open(owner, slug, { as }))).toEqual([name, id]);
    const [other, theirs] = await who(await open(guest, slug, { as: await app(guest) }));
    expect(other).toBe("Ben Hill");
    expect(theirs).not.toBe(id);
  });

  it("goes on under a new address with what was typed and the data, and takes the color of the page", async () => {
    const owner = await member(server.origin), slug = await publish(owner), { page, bridge, address, loads, frame, reads, shown } = await open(owner, slug);
    await reads("");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(240, 253, 244)");
    await frame().type("#name", "Half a na");
    const next = await addressOf(owner, slug, `?v=${address.versionId}&binding=${address.binding}`);
    expect(next.url).not.toBe(address.url);
    // A page says its color a few times at the start, and hears of the address each time. This one has to hear at once.
    await pause(1700);
    expect(bridge.renew(next)).toBe(true);
    await pause(100);
    expect(await frame().$eval("#name", input => (input as HTMLInputElement).value)).toBe("Half a na");
    expect(await frame().evaluate(() => document.querySelector("base")!.href)).toBe(next.url);
    await vote(frame(), "votes/one", true);
    await reads("one=true");
    expect(shown()).toBe(1);
    // Back on a page that was opened under the old address.
    await loads(() => frame().evaluate(() => { document.body.replaceChildren(); location.reload(); }));
    await vi.waitFor(async () => { expect(await frame().evaluate(() => [location.href, document.querySelector("h1")?.textContent, document.querySelector("base")!.href])).toEqual([address.url, "Votes", next.url]); });
  });

  it("says soon that the server has no page there, and nothing of that about one it has", async () => {
    const owner = await member(server.origin), slug = await publish(owner), before = Date.now();
    const none = await open(owner, slug, { part: "none.html" });
    expect([none.shown(), none.late()]).toEqual([0, 1]);
    expect(Date.now() - before).toBeLessThan(5000);
    const { frame, said, shown, late } = await open(owner, slug);
    await frame().click("#more");
    await pause(1500);
    expect([shown(), late(), said.some(text => text.includes('"empty"'))]).toEqual([1, 0, false]);
  });

  it("says when something else than a page of the artifact takes its place, and whether that was refused", async () => {
    const owner = await member(server.origin), slug = await publish(owner);
    await Promise.all(([["#dead", "here"], ["#notes", "here"], ["#settings", "left"], ["#form", "left"], ["script", "left"]] as const).map(async ([what, said]) => {
      const { frame, reads, empty } = await open(owner, slug);
      await reads("");
      await (what === "script" ? frame().evaluate(() => { location.href = "https://evil.test/"; }).catch(() => {}) : frame().click(what));
      await vi.waitFor(() => { expect(empty, what).toEqual([said]); }, 5000);
    }));
  }, 30_000);

  it("stays with its data when a link would open another app", async () => {
    const owner = await member(server.origin), { frame, reads, empty } = await open(owner, await publish(owner));
    await reads("");
    for (const link of ["#tel", "#mail", "#app"]) await frame().click(link);
    await pause(600);
    expect(empty).toEqual([]);
    await vote(frame(), "votes/one", true);
    await reads("one=true");
  });

  it("goes on answering when the frame has loaded nothing new, as an iPhone says after a refusal", async () => {
    const owner = await member(server.origin), { page, frame, reads, empty } = await open(owner, await publish(owner));
    await reads("");
    const load = () => page.evaluate(() => { document.querySelector("iframe")!.dispatchEvent(new Event("load")); });
    await load();
    await vi.waitFor(() => { expect(empty).toEqual(["here"]); });
    await vote(frame(), "votes/one", true);
    await reads("one=true");
    // The word of a page that was so short that its load came first.
    await frame().evaluate(() => { addEventListener("message", ({ data }) => { if (JSON.stringify(data).includes("reader-ready")) document.querySelector("h1")!.textContent = "Ready"; }); });
    await load();
    expect(await frame().$eval("h1", node => node.textContent)).toBe("Votes");
    await frame().evaluate(() => { parent.postMessage({ type: "artifact:platform-navigation-ready" }, "*"); });
    await vi.waitFor(async () => { expect(await frame().$eval("h1", node => node.textContent)).toBe("Ready"); });
    await pause(600);
    expect(empty).toEqual(["here"]);
    // The policy's word that it refused the move, after the load.
    await load();
    await page.evaluate(() => { document.dispatchEvent(new SecurityPolicyViolationEvent("securitypolicyviolation", { effectiveDirective: "frame-src" } as SecurityPolicyViolationEventInit)); });
    await vi.waitFor(() => { expect(empty).toEqual(["here", "left"]); });
  });

  it("waits for the word of the last page when one load follows another", async () => {
    const owner = await member(server.origin), { page, frame, reads, empty } = await open(owner, await publish(owner));
    await reads("");
    await frame().evaluate(() => { addEventListener("message", ({ data }) => { if (JSON.stringify(data).includes("reader-ready")) document.querySelector("h1")!.textContent = "Ready"; }); });
    await page.evaluate(() => {
      const iframe = document.querySelector("iframe")!, load = () => { iframe.dispatchEvent(new Event("load")); };
      load();
      setTimeout(load, 250);
      setTimeout(() => { window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data: { type: "artifact:platform-navigation-ready" } })); }, 320);
    });
    await pause(1000);
    expect([empty, await frame().$eval("h1", node => node.textContent), await page.evaluate(() => document.documentElement.style.colorScheme)]).toEqual([[], "Ready", ""]);
  });

  it("gives a tapped link to the app, and stays where it is", async () => {
    const owner = await member(server.origin), { frame, links, said, reads, loads } = await open(owner, await publish(owner));
    await reads("");
    await frame().click("#out");
    await frame().click("#other");
    await vi.waitFor(() => { expect(links).toEqual(["https://news.example.test/a", `${base()}/s/other`]); });
    await loads(() => frame().click("#more"));
    await vi.waitFor(async () => { expect(await frame().$eval("h1", node => node.textContent)).toBe("More"); });
    // Nobody follows the data of the page before any more.
    const calls = said.map(text => JSON.parse(text)), feed = calls.find(({ op }) => op === "events");
    expect(calls.filter(({ op, call }) => op === "stop" && call === feed.id)).toHaveLength(1);
  });

  it("keeps the clock free in both ways, and marks a place where it is", async () => {
    const owner = await member(server.origin), { page, frame, reads, question } = await open(owner, await publish(owner));
    await reads("");
    const room = () => frame().evaluate(() => getComputedStyle(document.documentElement).paddingTop);
    // Chrome has no clock, so the element that is as high as one gets a height here.
    await page.evaluate(() => { document.querySelector("i")!.style.height = "59px"; });
    await vi.waitFor(async () => { expect(await room()).toBe("59px"); });
    await frame().evaluate(() => { document.body.insertAdjacentHTML("afterbegin", '<header style="position:fixed;top:0;width:100%;height:40px">Menu</header>'); });
    await vi.waitFor(async () => { expect([await room(), await page.evaluate(() => document.querySelector("iframe")!.getBoundingClientRect().top)]).toEqual(["0px", 59]); });
    const { close } = question({});
    await vi.waitFor(async () => { expect(await frame().$eval("html", root => root.hasAttribute("data-artifact-comment-select"))).toBe(true); });
    const link = (await (await frame().$("#out"))!.boundingBox())!;
    await page.mouse.click(link.x + 4, link.y + 4);
    await vi.waitFor(async () => { expect(Math.abs(await page.$eval("#reslope-mark", mark => mark.getBoundingClientRect().top) - link.y)).toBeLessThan(4); });
    close();
  });

  describe("about the places of pins", () => {
    const place = (selector: string, exact: string, filePath = "index.html") => ({ threadId: `ours ${exact}`, anchor: { kind: "html", schemaVersion: 1, filePath, selector, quote: { exact }, viewport: { width: 390, height: 700 } } as const });
    const those = [place("h1", "Votes"), place("#end", "The last line"), place("h1", "More", "more.html")], slow = { timeout: 5000 };
    const long = votes.replace("</div>", '</div><p id="end">The last line</p>');
    /** Where it is on the screen: Chrome counts what is in the frame from the corner of the page around it, before any zoom. */
    async function top({ page, frame }: Awaited<ReturnType<typeof open>>, selector: string) {
      const inside = await frame().$eval(selector, node => node.getBoundingClientRect().top);
      return page.evaluate(inside => { const { offsetTop, scale } = window.visualViewport!; return Math.round((document.querySelector("iframe")!.getBoundingClientRect().top + inside - offsetTop) * scale); }, inside);
    }
    const near = async (phone: Awaited<ReturnType<typeof open>>, now: () => Record<string, number> | undefined, name: string, selector: string, apart = 1) => vi.waitFor(async () => {
      expect(Object.keys(now() ?? {})).toEqual([`ours ${name}`]);
      expect(Math.abs(now()![`ours ${name}`]! - await top(phone, selector))).toBeLessThanOrEqual(apart);
    }, slow);

    it("says where they are below the clock and zoomed in, hides them while the artifact scrolls, and is silent once they are gone", async () => {
      const owner = await member(server.origin), phone = await open(owner, await publish(owner, long)), { page, frame, reads, follow, words, said } = phone;
      await reads("");
      await page.evaluate(() => { document.querySelector("i")!.style.height = "59px"; });
      await frame().evaluate(() => { document.body.insertAdjacentHTML("afterbegin", '<header style="position:fixed;top:0;width:100%;height:40px">Menu</header>'); });
      const { all, now, close, ended } = follow(those);
      await near(phone, now, "Votes", "h1");
      expect(now()!["ours Votes"]).toBeGreaterThan(59);
      all.length = words.length = 0;
      const scrolled = Date.now();
      await frame().evaluate(async () => { for (let step = 0; step < 60; step++) { scrollBy(0, step < 35 ? 1 : -1); await new Promise(requestAnimationFrame); } });
      expect(all.length).toBeGreaterThan(0);
      expect(all.filter(Boolean)).toEqual([]);
      // Sixty steps, and ten words a second at most.
      expect(words.length).toBeLessThanOrEqual((Date.now() - scrolled) / 100 + 2);
      await near(phone, now, "Votes", "h1");
      await frame().evaluate(() => { scrollTo(0, 99_999); });
      await near(phone, now, "The last line", "#end");
      const session = await page.createCDPSession();
      await frame().evaluate(() => { scrollTo(0, 0); });
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
      // The script says whole numbers, which are two points each here.
      await near(phone, now, "Votes", "h1", 3);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await near(phone, now, "Votes", "h1");
      expect(ended()).toBe(0);
      close();
      await pause();
      const { length } = said;
      await frame().evaluate(async () => {
        for (let step = 0; step < 20; step++) { scrollBy(0, 9); await new Promise(requestAnimationFrame); }
        parent.postMessage({ protocol: "artifact-comments", event: { type: "places", places: [] } }, "*");
      });
      await pause();
      expect(said.length).toBe(length);
    });

    it("tells of the next page and of a plain file, over which none may stay, and of the way back", async () => {
      const owner = await member(server.origin), phone = await open(owner, await publish(owner)), { page, frame, reads, follow } = phone;
      await reads("");
      let pins = follow(those);
      const next = async (go: () => Promise<unknown>) => { await go(); await vi.waitFor(() => { expect(pins.ended()).toBe(1); }, slow); pins.close(); pins = follow(those); };
      await near(phone, pins.now, "Votes", "h1");
      await next(() => frame().click("#more"));
      await near(phone, pins.now, "More", "h1");
      await next(() => page.evaluate(() => { history.back(); }));
      await near(phone, pins.now, "Votes", "h1");
      await next(() => frame().click("#notes"));
      await pause(1000);
      expect([pins.all, pins.ended()]).toEqual([[], 0]);
      await next(() => page.evaluate(() => { history.back(); }));
      await near(phone, pins.now, "Votes", "h1");
      pins.close();
    }, 30_000);

    it("leaves the artifact its own way to the comments, with the file that is shown", async () => {
      const owner = await member(server.origin), slug = await publish(owner, votes, { comments: "composer_only" }), phone = await open(owner, slug, { as: await app(owner) }), { bridge, frame, reads, follow, composes } = phone;
      await reads("");
      const asks = () => frame().evaluate(async () => (await (window as unknown as Artifact).reslope.use("comments"))!.openComposer!().then(() => "open", (error: { code: string }) => error.code));
      let pins = follow(those);
      await near(phone, pins.now, "Votes", "h1");
      expect(await asks()).toBe("open");
      await frame().evaluate(() => { scrollBy(0, 5); });
      await near(phone, pins.now, "Votes", "h1");
      await frame().click("#more");
      await vi.waitFor(() => { expect(pins.ended()).toBe(1); }, slow);
      pins.close();
      pins = follow(those);
      await near(phone, pins.now, "More", "h1");
      expect(await asks()).toBe("open");
      expect(composes).toEqual([["index.html", undefined], ["more.html", undefined]]);
      await pause();
      expect(pins.ended()).toBe(0);
      await near(phone, pins.now, "More", "h1");
      // A page that has not said which one it is: not the file of the one before, and no error.
      pins.close();
      bridge.comments({ protocol: "nobody answers this" } as never, true);
      await pause();
      expect([await asks(), composes.length]).toEqual(["unavailable", 2]);
    }, 30_000);

    it("does not end a question that begins while the last word about them is under way", async () => {
      const owner = await member(server.origin), phone = await open(owner, await publish(owner)), { page, frame, reads, follow, question, hold, arrive, said } = phone;
      await reads("");
      const pins = follow(those);
      await near(phone, pins.now, "Votes", "h1");
      hold();
      await frame().click("#more");
      await vi.waitFor(() => { expect(said.some(text => text.includes('"said":null'))).toBe(true); }, slow);
      pins.close();
      const { answers, close } = question({});
      arrive();
      await vi.waitFor(async () => { expect(await frame().$eval("html", root => root.hasAttribute("data-artifact-comment-select"))).toBe(true); });
      expect(answers).toEqual([]);
      const title = (await (await frame().$("h1"))!.boundingBox())!;
      await page.mouse.click(title.x + 4, title.y + 4);
      await vi.waitFor(() => { expect(answers).toMatchObject([{ place: { filePath: "more.html" } }]); });
      close();
    });

    it("takes only its own ids, each once and as numbers, and nothing too long or too often, from an artifact that says what it likes", async () => {
      const owner = await member(server.origin), { frame, follow, words, page } = await open(owner, await publish(owner, quiet));
      // It hears what the script hears, and answers as well.
      await frame().evaluate(() => {
        const heard: { command: { type: string; markers: { threadId: string }[] } }[] = [];
        Object.assign(window, { heard });
        addEventListener("message", event => { if (event.data.protocol !== "artifact-comments") return; heard.push(event.data); event.stopImmediatePropagation(); }, true);
      });
      const pins = follow([place("h1", "Quiet"), place("p", "Second")]);
      const says = (kind: string) => frame().evaluate(kind => {
        const { heard } = window as unknown as { heard: { channelId: string; command: { type: string; markers: { threadId: string }[] } }[] }, last = heard.at(-1)!, ids = heard.filter(({ command }) => command.type === "markers" && command.markers.length).at(-1)?.command.markers.map(({ threadId }) => threadId) ?? [];
        const at = (threadId: string, y: unknown = 50, more: object = {}) => ({ threadId, x: 10, y, width: 100, height: 20, edge: 200, seen: true, ...more }), other = "00000000-0000-4000-8000-000000000000";
        const word = (event: object, more: object = {}) => parent.postMessage({ ...last, command: undefined, event, ...more }, "*"), places = (...places: object[]) => word({ type: "places", places });
        if (kind === "ready") word({ type: "ready", filePath: "index.html" });
        if (kind === "both") places(at(ids[0]!), at(ids[1]!, 90));
        if (kind === "twice") places(at(ids[0]!), at(ids[0]!, 60), at(ids[1]!, 90));
        if (kind === "forged") places(at(other), at(ids[1]!, 95), at("ours Quiet"));
        if (kind === "no number") places(at(ids[0]!, "50"), at(ids[1]!));
        if (kind === "endless") places(at(ids[0]!, Infinity), at(ids[1]!));
        if (kind === "too many") places(...Array.from({ length: 321 }, () => at(ids[0]!)));
        if (kind === "too long") places(at("x".repeat(70_000)), at(ids[1]!));
        if (kind === "channel") word({ type: "places", places: [at(ids[0]!, 70)] }, { channelId: other });
        if (kind === "flood") for (let each = 0; each < 40; each++) for (const type of ["ready", "places", "located", "selected", "key", "cancelled"]) word({ type, filePath: "index.html", places: [], more: "x".repeat(2000) });
        if (kind === "storm") for (let each = 0; each < 5000; each++) places(at(ids[0]!, each % 600));
      }, kind);
      const hears = async (kind: string) => { await says(kind); await pause(500); return pins.now(); }, both = { "ours Quiet": 50, "ours Second": 90 };
      await vi.waitFor(async () => { expect(await frame().evaluate(() => (window as unknown as { heard: unknown[] }).heard.length)).toBeGreaterThan(0); });
      await says("ready");
      await pause();
      expect(await hears("both")).toEqual(both);
      expect(await hears("twice")).toEqual({ "ours Quiet": 60, "ours Second": 90 });
      expect(await hears("forged")).toEqual({ "ours Second": 95 });
      await hears("both");
      for (const kind of ["no number", "endless", "too many", "too long", "channel"]) expect(await hears(kind), kind).toEqual(both);
      words.length = 0;
      const began = Date.now();
      await hears("storm");
      expect(words.length).toBeLessThanOrEqual((Date.now() - began) / 100 + 2);
      expect(await page.evaluate(() => document.querySelectorAll("#reslope-mark").length)).toBe(0);
      words.length = 0;
      await hears("flood");
      // What the window shows, one `ready` and one `places`.
      expect(words.map(said => (said as unknown[]).length).filter(length => length > 3)).toEqual([]);
      expect(words.length).toBeGreaterThan(0);
      pins.close();
      // The last that it hears is an empty list.
      expect(await vi.waitFor(async () => frame().evaluate(() => { const last = (window as unknown as { heard: { command: object }[] }).heard.slice(-2).map(({ command }) => command); if ((last[1] as { type: string }).type !== "cancel") throw new Error("not yet"); return last; }))).toEqual([{ type: "markers", markers: [], visible: false }, { type: "cancel" }]);
    }, 30_000);
  });

  it("shows a file of the artifact below the clock and in the phone's own colors, and no refused move", async () => {
    const owner = await member(server.origin), { page, frame, reads, loads, empty } = await open(owner, await publish(owner));
    await reads("");
    await page.evaluate(() => { document.querySelector("i")!.style.height = "59px"; });
    const look = () => page.evaluate(() => [document.querySelector("iframe")!.getBoundingClientRect().top, getComputedStyle(document.documentElement).backgroundColor]);
    const seen = (top: number, color: string) => vi.waitFor(async () => { expect(await look()).toEqual([top, color]); });
    await seen(0, "rgb(240, 253, 244)");
    await loads(() => frame().click("#notes"));
    await seen(59, "rgb(255, 255, 255)");
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    // The same as the file in the frame has behind its text.
    await seen(59, "rgb(18, 18, 18)");
    await loads(() => page.evaluate(() => { history.back(); }));
    await seen(0, "rgb(240, 253, 244)");
    await reads("");
    await frame().click("#settings");
    await vi.waitFor(() => { expect(empty).toEqual(["here", "left"]); });
    expect(await look()).toEqual([0, "rgb(240, 253, 244)"]);
  });

  it("fits a linked picture that is wider than the screen, and the way back leads to the artifact", async () => {
    const owner = await member(server.origin), picture = await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#336699" } }).png().toBuffer();
    const form = new FormData();
    for (const [name, value] of Object.entries({ title: "Trip", mode: "folder", capabilities: JSON.stringify({ db: {} }) })) form.set(name, value);
    for (const [path, content] of [["index.html", `${quiet}<a href="map.png">Map</a><img src="map.png" width="40">`], ["map.png", new Uint8Array(picture)]] as const) { form.append("files", new File([content], path)); form.append("paths", path); }
    const { "content-type": _, ...headers } = owner.headers as Record<string, string>, reply = await asOwner(`${base()}/api/v1/artifacts`, { method: "POST", headers, body: form });
    expect(reply.status, await reply.clone().text()).toBeLessThan(300);
    const { page, frame, loads, empty } = await open(owner, (await reply.json()).slug);
    // In the page of the artifact it is what was published.
    await vi.waitFor(async () => { expect(await frame().$eval("img", image => (image as HTMLImageElement).naturalWidth)).toBe(1280); });
    await loads(() => frame().click("a"));
    await vi.waitFor(async () => { expect(await frame().evaluate(() => [document.querySelector("a"), document.images[0]?.naturalWidth, document.images[0]?.getBoundingClientRect().width, document.documentElement.scrollWidth])).toEqual([null, 1280, 390, 390]); });
    expect(empty).toEqual([]);
    await loads(() => page.evaluate(() => { history.back(); }));
    await vi.waitFor(async () => { expect(await frame().$eval("h1", title => title.textContent)).toBe("Quiet"); });
  });

  it("takes the colors of a file away again when the person goes back, also for a page in oklch()", async () => {
    const owner = await member(server.origin), { page, frame, loads } = await open(owner, await publish(owner, `${quiet}<style>html{background:oklch(0.3 0.1 250)}</style><a href="notes.txt">Notes</a>`));
    const colors = () => page.evaluate(() => { const { backgroundColor, colorScheme } = getComputedStyle(document.documentElement); return [backgroundColor, colorScheme]; }), own = ["rgb(0, 46, 93)", "normal"];
    await vi.waitFor(async () => { expect(await colors()).toEqual(own); });
    await loads(() => frame().click("a"));
    await vi.waitFor(async () => { expect(await colors()).toEqual(["rgb(255, 255, 255)", "light dark"]); });
    await loads(() => page.evaluate(() => { history.back(); }));
    await vi.waitFor(async () => { expect(await colors()).toEqual(own); });
  });

  it.each([["goes on", "the same person", "editor"], ["ends", "somebody else", "editor"], ["ends", "somebody who may only read", "viewer"]] as const)(
    "%s after the session was ended and %s has signed in", async (result, _, role) => {
      const [owner, guest] = [await member(server.origin), await member(server.origin)], slug = await publish(owner), { id } = (await getSiteBySlug(slug))!;
      await putUserSiteRole(rbacQuery, id, guest.id, role, null);
      const reader = { ...owner }, { frame, reads, greeted } = await open(reader, slug);
      await vi.waitFor(() => { expect(greeted()).toBe(1); }, 5000);
      await vote(frame(), "votes/one", true);
      await reads("one=true");
      // The page was opened for the owner. From now on the requests carry this session, as in a browser.
      const { cookie } = await mintSession(new Request(server.origin), result === "ends" ? guest.id : owner.id);
      reader.headers = { ...owner.headers, cookie: cookie.split(";")[0] };
      await revokeBrowserSessions([owner.session.id]);
      if (result === "ends") {
        const read = () => frame().evaluate(async () => (await (window as unknown as Artifact).db.doc("votes/one").get()).data());
        await expect(read()).rejects.toThrow();
        return reads("ended unavailable");
      }
      // The feed looks when the artifact changes, and otherwise every 25 seconds.
      await notifySiteVersion(id, "none");
      await vi.waitFor(() => { expect(greeted()).toBe(2); }, 12_000);
      await vote(frame(), "votes/two", false);
      await reads("one=true,two=false");
    }, 30_000);

  it("ends all of it when access is taken away", async () => {
    const [owner, guest] = [await member(server.origin), await member(server.origin)], slug = await publish(owner), { id } = (await getSiteBySlug(slug))!;
    await putUserSiteRole(rbacQuery, id, guest.id, "editor", null);
    const { frame, reads } = await open(guest, slug);
    await reads("");
    await putUserSiteRole(rbacQuery, id, guest.id, null, null);
    expect(await frame().evaluate(() => (window as unknown as Artifact).db.doc("votes/one").set({ yes: true }).then(() => "written", (error: { code: string }) => error.code))).not.toBe("written");
    await reads("ended unavailable");
  });

  describe("around a hostile artifact", () => {
    it("lets it reach neither the app nor the page around it", async () => {
      const owner = await member(server.origin), other = await publish(owner), { binding } = await addressOf(owner, other);
      const { frame, links, said, asked } = await open(owner, await publish(owner, quiet));
      await pause();
      const before = said.length;
      const reached = await frame().evaluate(async (slug, binding) => {
        const reached: string[] = [], tries: Record<string, () => unknown> = {
          "the app": () => (window as unknown as Around).ReactNativeWebView!.postMessage, "the bridge": () => (parent as unknown as Around).artifactPage, "the page": () => parent.document.body, "the top": () => { top!.location.href = "https://evil.test/"; },
          "a window": () => { if (!window.open("https://evil.test/")) throw new Error("none"); }, "a cookie": () => { if (!document.cookie) throw new Error("none"); },
          "the server": async () => { await fetch(`/team/api/v1/artifacts/${slug}/data`, { credentials: "include" }); },
        };
        for (const [name, act] of Object.entries(tries)) try { await act(); reached.push(name); } catch { /* As it should be. */ }
        // What the page says to the app, and what the app says to the page.
        for (const message of [{ nonce: "", id: 1, op: "read", body: { action: "list", path: "votes" } }, { op: "discover" }, { id: 1, status: 200, body: "{}" }, { renew: "https://evil.test/" },
          { start: { nonce: "mine", address: `/team/api/preview/${slug}/`, binding } }]) { parent.postMessage(message, "*"); parent.postMessage(JSON.stringify(message), "*"); }
        for (const url of ["javascript:alert(1)", "https://team.test@evil.test/", "dev.reslope.app:/signed-in", `${new URL(document.baseURI).origin}/team/api/preview/${slug}~v3.x/`, 7, null, { url: 1 }]) parent.postMessage({ type: "artifact:external-navigation", url, op: "read", slug }, "*");
        parent.postMessage({ type: "artifact:platform-navigation", path: "@evil.test/" }, "*");
        parent.postMessage({ type: "artifact:platform-navigation", path: `/api/preview/${slug}~v3.x/` }, "*");
        // A frame of its own, as somebody else's page would be in it.
        const inner = Object.assign(document.createElement("iframe"), { srcdoc: '<script>top.postMessage({ type: "artifact:external-navigation", url: "https://news.example.test/" }, "*")</scr' + "ipt>" });
        document.body.append(inner);
        return reached;
      }, other, binding);
      expect(reached).toEqual([]);
      await pause();
      expect(links).toEqual([]);
      expect(said.slice(before).map(text => JSON.parse(text).op).filter(op => op !== "link")).toEqual([]);
      expect(asked).toEqual([]);
    });

    it("answers it for its own data only, whatever it asks the page around it for", async () => {
      const owner = await member(server.origin), other = await publish(owner), slug = await publish(owner, quiet), { versionId } = await addressOf(owner, other);
      const { page, frame, asked } = await open(owner, slug);
      await pause();
      const answers = await frame().evaluate(async (slug, versionId) => {
        const { port1, port2 } = new MessageChannel(), channelId = "c".repeat(32), got: Record<string, unknown> = {};
        const seal = (rpc: object) => ({ protocol: "artifact-runtime", schemaVersion: 1, channelId, rpc: { jsonrpc: "2.0", ...rpc } });
        port1.onmessage = ({ data }) => { got[data.rpc.id] = data.rpc.error?.data.code ?? "answered"; };
        const own = /"([0-9a-f-]{36})"/.exec(document.documentElement.innerHTML)![1];
        parent.postMessage(seal({ id: 1, method: "runtime.use", params: { name: "db", readerBinding: own } }), "*", [port2]);
        await new Promise(done => setTimeout(done, 300));
        for (const [id, method, params] of [
          [2, "db.get", { action: "get", path: "votes/me", slug }], [3, "db.get", { action: "get", path: "votes/me", version_id: versionId }], [4, "db.get", { action: "list", path: "votes", method: "DELETE" }],
          [5, "db.get", { action: "list", path: `../../${slug}/data` }], [6, "db.get", { action: "list", path: "votes", headers: { cookie: "x" } }],
        ] as const) parent.postMessage(seal({ id, method, params }), "*");
        for (const [id, method, params] of [
          [7, "runtime.call", { action: "connector_status" }], [8, "runtime.call", { action: "connector_run", name: "mail" }], [9, "artifact.publish", "a".repeat(300 * 1024)], [10, "downloads.save", { filename: "a.txt", data: "a" }],
          [11, "comments.openComposer", {}], [12, "db.write", { action: "set", path: "votes/me", data: { text: "a".repeat(300 * 1024) } }], [13, "runtime.call", { action: "me", slug }], [14, "runtime.call", { action: "me" }],
        ] as const) port1.postMessage(seal({ id, method, params }));
        await new Promise(done => setTimeout(done, 1000));
        return got;
      }, other, versionId);
      expect(answers).toMatchObject({ 1: "answered", 7: "answered", 8: "not_granted", 9: "not_granted", 14: "answered" });
      for (const id of [2, 3, 4, 5, 6, 10, 11, 12, 13]) expect(answers[id], `message ${id}`).not.toBe("answered");

      const own = new RegExp(`^(GET|POST) /api/v1/artifacts/${slug}/(data(/(read|write|freshness|runtime(/publish)?))?|events)\\?version_id=[\\w-]+$`);
      expect(asked.filter(each => !own.test(each))).toEqual([]);
      expect(asked.every(each => !each.includes(versionId))).toBe(true);
      expect(await page.evaluate(() => location.pathname)).toBe("/team/page");
    });

    it("does not let a thousand calls through at once", async () => {
      const owner = await member(server.origin), { frame, reads, peak, asked } = await open(owner, await publish(owner));
      await reads("");
      const failed = await frame().evaluate(async () => (await Promise.allSettled(Array.from({ length: 1000 }, () => (window as unknown as Artifact).db.doc("votes/one").get()))).filter(({ status }) => status === "rejected").length);
      expect(failed).toBeGreaterThan(500);
      expect(peak()).toBeLessThanOrEqual(130);
      expect(asked.length).toBeLessThan(300);
      await vote(frame(), "votes/one", true);
      await reads("one=true");
    });

    it("does not let its frame leave for another place", async () => {
      const owner = await member(server.origin), slug = await publish(owner);
      for (const to of [`${base()}/s/${slug}`, "https://evil.test/", "data:text/html,<h1>Mine</h1>"]) {
        const { page, frame, reads } = await open(owner, slug);
        await reads("");
        const loaded: string[] = [];
        page.on("request", request => { loaded.push(request.url()); });
        await frame().evaluate(to => { location.href = to; }, to).catch(() => {});
        await vi.waitFor(() => { expect(frame().url()).toBe("chrome-error://chromewebdata/"); });
        await pause();
        // Chrome's own page about the refusal has pictures in it.
        expect(loaded.filter(url => !url.startsWith("data:image/"))).toEqual([]);
        expect(await page.evaluate(() => location.pathname)).toBe("/team/page");
      }
    });
  });
});
