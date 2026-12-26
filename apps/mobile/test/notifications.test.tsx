import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { accountsNow, loadAccounts, openLibrary, signOut, useAccounts } from "../src/accounts.ts";
import Start from "../src/app/index.tsx";
import NotificationsPage from "../src/app/notifications.tsx";
import { connections, requests } from "../src/connections.ts";
import { DataProvider, type Library, type Notice } from "../src/data.ts";
import { readNotices } from "../src/notices.ts";
import { sampleData, studio, team } from "../src/samples/data.ts";
import { createInbox } from "../src/screens/inbox.ts";
import { setAllowsHttp, useAllowsHttp } from "../src/settings.ts";

const settled = () => new Promise(done => setTimeout(done, 20));

describe("one list from several accounts", () => {
  type Answer = Awaited<ReturnType<typeof sampleData.readNotices>>;
  let asked: { of: string; after?: number; signal: AbortSignal; answer: (value: Answer) => Promise<unknown> }[], inbox: ReturnType<typeof createInbox>;
  const note = (createdAt: number): Notice => ({ id: `${createdAt}`, createdAt, read: false, mentioned: true, agent: false, excerpt: "", title: "" });
  /** The notices of these times, with more behind the last one if `next`. */
  const page = (times: number[], next?: number): Answer => ({ ok: true, items: times.map(note), next: next === undefined ? undefined : { time: next, id: `${next}` } });
  const offline: Answer = { ok: false, reason: "offline" };
  const shown = () => inbox.now().items.map(({ notice }) => notice.createdAt);
  const questions = () => asked.map(({ of, after }) => `${of} ${after ?? "first"}`);
  const answer = (of: string, value: Answer) => asked.filter(each => each.of === of).at(-1)!.answer(value);
  beforeEach(() => {
    asked = [];
    inbox = createInbox(({ name }, after, signal) => new Promise(resolve => { asked.push({ of: name, after: after?.time, signal, answer: value => { resolve(value); return settled(); } }); }));
    inbox.follow([team, studio]);
  });
  afterEach(() => inbox.stop());

  it("has the newest first, and waits for all before it shows the first", async () => {
    await answer("Team", page([9, 5]));
    assert.equal(inbox.now().pinned, undefined);
    await answer("Studio", page([7, 3]));
    assert.deepEqual([inbox.now().pinned, shown(), inbox.now().next], [[], [9, 7, 5, 3], undefined]);
  });

  it("ends where a server still has more, and asks only that one for the rest", async () => {
    await answer("Team", page([9, 8], 8));
    await answer("Studio", page([7, 3], 3));
    assert.deepEqual([shown(), inbox.now().next], [[9, 8], 1]);
    void inbox.more();
    await answer("Team", page([6, 2], 2));
    assert.deepEqual([shown(), questions()], [[9, 8, 7, 6, 3], ["Team first", "Studio first", "Team 8"]]);
    void inbox.more();
    await answer("Studio", page([1]));
    assert.deepEqual([shown(), questions().at(-1)], [[9, 8, 7, 6, 3, 2], "Studio 3"]);
  });

  it("looks further where a page holds nothing that can be opened, but not for ever", async () => {
    await answer("Studio", page([]));
    await answer("Team", page([], 90));
    assert.deepEqual([shown(), inbox.now().next], [[], 1]);
    for (const next of [80, 70, 60, 50]) await answer("Team", page([], next));
    assert.equal(inbox.now().stuck, false);
    await answer("Team", page([], 40));
    assert.deepEqual([inbox.now().stuck, questions().length], [true, 7]);
    void inbox.moreAgain();
    assert.equal(questions().at(-1), "Team 40");
    await answer("Team", page([30]));
    assert.deepEqual([shown(), inbox.now().next, inbox.now().stuck], [[30], undefined, false]);
  });

  it("keeps the others where one gives no answer, and asks only that one again", async () => {
    await answer("Team", page([9]));
    await answer("Studio", offline);
    assert.deepEqual([shown(), inbox.now().problem, inbox.now().silent.map(({ library, reason }) => [library.name, reason])], [[9], undefined, [["Studio", "offline"]]]);
    inbox.now().silent[0]!.again();
    await answer("Studio", page([10]));
    assert.deepEqual([shown(), inbox.now().silent, questions()], [[10, 9], [], ["Team first", "Studio first", "Studio first"]]);
    void inbox.refresh();
    await answer("Team", offline);
    await answer("Studio", page([10]));
    assert.deepEqual([shown(), inbox.now().silent.length], [[10, 9], 1]);
  });

  it("says that there is no list only if nobody answers", async () => {
    await answer("Team", offline);
    assert.equal(inbox.now().problem, undefined);
    await answer("Studio", { ok: false, reason: "refused" });
    assert.equal(inbox.now().problem, "offline");
  });

  it("drops an account with all that it has, also what comes later", async () => {
    await answer("Team", page([9], 9));
    await answer("Studio", page([8]));
    void inbox.refresh();
    inbox.follow([studio]);
    assert.deepEqual([shown(), asked[2]!.signal.aborted], [[8], true]);
    await asked[2]!.answer(page([9]));
    assert.deepEqual([shown(), inbox.now().next], [[8], undefined]);
  });
});

describe("the notifications", () => {
  let root: Root, page = <NotificationsPage />;
  /** What each server says, by its name in the address, and what it was asked. */
  let says: Record<string, unknown>, asked: string[];
  const real = phone.fetch, hour = 3_600_000;
  const item = (id: string, more = {}) => ({ id, available: true, createdAt: Date.now() - 2 * hour, readAt: null, author: "Priya Nair", agent: false, mentioned: false, excerpt: `Text of ${id}`, siteTitle: "Q3 revenue review", shared: false, ...more });
  const all = (...items: unknown[]) => ({ items, nextCursor: null, unread: 1 });
  function App() {
    const accounts = useAccounts(), allowsHttp = useAllowsHttp();
    return accounts && <DataProvider value={{ ...sampleData, readNotices, accounts, openLibrary, allowsHttp, setAllowsHttp }}>{page}</DataProvider>;
  }
  const draw = () => act(async () => { root.render(<App />); await settled(); });
  const text = () => document.body.textContent!;
  const rows = () => [...document.querySelectorAll("article [aria-label]")].map(each => each.getAttribute("aria-label")).filter(label => label!.includes(", "));
  const press = (name: string) => act(async () => { [...document.querySelectorAll<HTMLElement>("[role=button], button")].find(each => (each.getAttribute("aria-label") ?? each.textContent!).includes(name))!.click(); await settled(); });
  async function add(name: string, scheme = "https") {
    const { id } = await connections.add({ baseUrl: `${scheme}://${name}.example.test`, allowInsecureHttp: scheme === "http", label: name, account: { subject: name, email: `${name}@example.test` } }, { accessToken: name, refreshToken: name });
    await act(async () => { await loadAccounts(); openLibrary(id); });
    return accountsNow()!.libraries.find(library => library.id === id)!;
  }

  beforeEach(() => {
    [says, asked, page] = [{}, [], <NotificationsPage />];
    phone.went.length = 0;
    phone.fetch = async (address, init) => {
      const url = new URL(address), headers = new Headers(init.headers), name = url.hostname.split(".")[0]!, person = headers.get("cookie")?.split("=")[1];
      const json = (value: unknown, status = 200, more = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "reslope-account": headers.get("reslope-account") ?? "", ...more } });
      if (url.pathname === "/api/v1/auth/app-session") return json({ account: { id: name }, expiresAt: Date.now() + 1e6 }, 200, { "set-cookie": `${url.protocol === "https:" ? "__Host-" : ""}reslope_session=${name}; Path=/` });
      if (url.pathname === "/oauth/token") return says[name] === "ended" ? json({ error: "invalid_grant" }, 400) : json({ access_token: name, refresh_token: name, expires_in: 3600 });
      if (url.pathname === "/api/v1/auth/me") return json({ user: person ? { id: person } : null });
      if (url.pathname !== "/api/v1/notifications") return new Response(null, { status: 404 });
      asked.push(`${person} ${name}${url.search}`);
      const said = await says[name];
      if (said === undefined) throw new Error("No route");
      if (said === "ended") return json({ error: "No" }, 401);
      return typeof said === "number" ? json(all(), said) : json(said);
    };
    root = createRoot(document.body.appendChild(document.createElement("main")));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    for (const { id } of await connections.list()) {
      await requests.signOut(id);
      await connections.remove(id);
    }
    phone.fetch = real;
    setAllowsHttp(false);
    await loadAccounts();
  });

  it("says in one line who did what, where and when, and whether it is new", async () => {
    says.team = all(item("a", { mentioned: true, createdAt: Date.now() }), item("b", { agent: true, excerpt: "", readAt: 1, createdAt: Date.now() - 48 * hour }), item("c", { shared: true, shareLabel: "Northwind legal", author: null, createdAt: Date.now() - 72 * hour }));
    await add("team");
    await draw();
    assert.deepEqual(rows(), [
      "Unread, Priya Nair mentioned you, Just now, Text of a, Q3 revenue review",
      "Priya Nair, Agent, replied, 2 days ago, Image attachment, Q3 revenue review",
      "Unread, Participant replied, 3 days ago, Text of c, Q3 revenue review · Northwind legal, Opens in the browser",
    ]);
    assert.deepEqual([...document.querySelectorAll("[role=heading]")].map(each => each.textContent), ["Notifications", "Today", "Earlier"]);
  });

  it("leaves out what cannot be opened or read, and lets no text turn or hide what is around it", async () => {
    const bad = "Mei\u202e\nTan", long = "x".repeat(900);
    says.team = all(item("a", { author: bad, excerpt: bad, siteTitle: bad }), { id: "b", available: false, createdAt: 5, readAt: null }, item("../c"), item("d", { createdAt: "now" }), "e", item("f", { author: long, excerpt: long, siteTitle: long, more: 1 }));
    const answer = await readNotices(await add("team"), undefined, new AbortController().signal);
    assert.deepEqual(answer.ok && answer.items.map(({ id, author, excerpt, title }) => [id, author, excerpt, title]), [["a", "Mei Tan", "Mei Tan", "Mei Tan"], ["f", long.slice(0, 60), long.slice(0, 240), long.slice(0, 500)]]);
  });

  it("asks each server as its own account, and for the next page by the last notice", async () => {
    says.team = { ...all(item("a")), nextCursor: { time: 5, id: "a" } };
    says.studio = all(item("b"));
    const library = await add("team");
    await add("studio");
    await draw();
    assert.deepEqual(asked, ["team team", "studio studio"]);
    assert.deepEqual(rows().map(row => row!.split(", ").at(-1)), ["Q3 revenue review · team", "Q3 revenue review · studio"]);
    const next = await readNotices(library, { time: 5, id: "a" }, new AbortController().signal);
    assert.deepEqual([next.ok && next.next, asked.at(-1)], [{ time: 5, id: "a" }, "team team?before=5&id=a"]);
  });

  it("takes no answer for one that is too large, broken or refused", async () => {
    const library = await add("team"), why = async (said: unknown) => { says.team = said; const answer = await readNotices(library, undefined, new AbortController().signal); return answer.ok ? "" : answer.reason; };
    assert.deepEqual([await why(undefined), await why(500), await why({ items: "none" }), await why({ ...all(), nextCursor: { time: "1", id: "a" } }), await why(all("x".repeat(1024 * 1024)))], ["offline", "refused", "refused", "refused", "refused"]);
  });

  it("says in one line for each account why it has nothing here, and what helps", async () => {
    says.team = all(item("a"));
    says.studio = "ended";
    await add("lab", "http");
    const { id } = await add("studio");
    await add("print");
    await add("team");
    await draw();
    for (const line of ["lab’s address isn’t encrypted Open", "Your session with studio has expired. Sign in", "print can’t be reached Try again"]) assert.ok(text().includes(line), line);
    assert.equal(rows().length, 1);
    says.print = all(item("b"));
    asked = [];
    await press("print can’t be reached");
    assert.deepEqual([rows().length, asked], [2, ["print print"]]);
    assert.ok(!text().includes("print can’t"));
    await press("Your session with studio");
    assert.deepEqual([accountsNow()!.current!.id, phone.went], [id, ["dismissTo /"]]);
  });

  it("says that there is nothing new, or that nobody answers", async () => {
    says.team = all();
    await add("team");
    await draw();
    assert.match(text(), /Nothing newMentions and replies appear here\./);
    await act(async () => root.render(null));
    delete says.team;
    await draw();
    assert.match(text(), /team can’t be reached/);
    await add("studio");
    await act(async () => root.render(null));
    await draw();
    assert.match(text(), /Your servers can’t be reached/);
    says.studio = all(item("a"));
    await press("Try again");
    assert.equal(rows().length, 1);
  });

  it("has nothing of an account that is signed out, also when its answer comes late", async () => {
    let late!: (said: unknown) => void;
    says.team = all(item("a"));
    says.studio = new Promise(resolve => { late = resolve; });
    await add("team");
    const { id } = await add("studio");
    await draw();
    await act(async () => { await signOut(id); late(all(item("b"))); await settled(); });
    assert.deepEqual(rows(), ["Unread, Priya Nair replied, 2 hours ago, Text of a, Q3 revenue review"]);
  });

  it("goes back to the library where no account can be asked", async () => {
    await add("team", "http");
    await draw();
    assert.deepEqual([phone.went, asked], [["dismissTo /"], []]);
  });

  it("opens with the bell of a library that can be used", async () => {
    page = <Start />;
    await add("team");
    await draw();
    await press("Notifications");
    assert.deepEqual(phone.went, ["navigate /notifications"]);
    await add("lab", "http");
    await draw();
    assert.equal(document.querySelector("[aria-label=Notifications]"), null);
  });
});
