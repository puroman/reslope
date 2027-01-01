import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { accountsNow, loadAccounts, openLibrary, signOut, useAccounts } from "../src/accounts.ts";
import ArtifactScreen from "../src/app/artifact/[slug].tsx";
import Start from "../src/app/index.tsx";
import MailPage from "../src/app/mail.tsx";
import NotificationsPage from "../src/app/notifications.tsx";
import { connections, requests } from "../src/connections.ts";
import { DataProvider, type CommentServer, type Data, type Library, type Notice } from "../src/data.ts";
import { hasUnread, readNotice, readNotices, readNoticeTarget } from "../src/notices.ts";
import { sampleComments } from "../src/samples/comments.ts";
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
  let says: Record<string, unknown>, asked: string[], went: string[];
  /** Where each notice leads, by its id: an answer, or a status. */
  let leads: Record<string, unknown>;
  /** What the artifact's own server says once it is open. */
  let preview: Awaited<ReturnType<Data["previewAddress"]>>, comments: Partial<CommentServer>;
  const real = phone.fetch, hour = 3_600_000;
  const item = (id: string, more = {}) => ({ id, available: true, createdAt: Date.now() - 2 * hour, readAt: null, author: "Priya Nair", agent: false, mentioned: false, excerpt: `Text of ${id}`, siteTitle: "Q3 revenue review", shared: false, ...more });
  const all = (...items: unknown[]) => ({ items, nextCursor: null, unread: 1 });
  function App() {
    const accounts = useAccounts(), allowsHttp = useAllowsHttp();
    return accounts && <DataProvider value={{ ...sampleData, readNotices, readNoticeTarget, readNotice, hasUnread, openInBrowser: (base, path) => void went.push(`${base}${path}`), commentServer: ({ id }) => { went.push(`comments of ${id}`); return { ...sampleComments(), ...comments }; }, previewAddress: async ({ id }, slug, _signal, { version }) => { went.push(`${slug} ${version} of ${id}`); return preview; }, accounts, openLibrary, allowsHttp, setAllowsHttp }}>{page}</DataProvider>;
  }
  const draw = () => act(async () => { root.render(<App />); await settled(); });
  const text = () => document.body.textContent!;
  const rows = () => [...document.querySelectorAll("article [aria-label]")].map(each => each.getAttribute("aria-label")).filter(label => label!.includes(", "));
  const press = (name: string) => act(async () => { [...document.querySelectorAll<HTMLElement>("[role=button], button")].find(each => (each.getAttribute("aria-label") ?? each.textContent!).includes(name))!.click(); await settled(); });
  /** Taps a row, and opens what that leads to over the list. */
  async function mail(name: string) {
    await press(name);
    const { pathname, params } = JSON.parse(phone.went.pop()!.replace("navigate ", ""));
    assert.equal(pathname, "/mail");
    window.history.replaceState(null, "", `/?${new URLSearchParams(params)}`);
    page = <><NotificationsPage /><MailPage key={params.notice} /></>;
    await draw();
  }
  const go = () => press("Open in artifact");
  async function add(name: string, scheme = "https") {
    const { id } = await connections.add({ baseUrl: `${scheme}://${name}.example.test`, allowInsecureHttp: scheme === "http", label: name, account: { subject: name, email: `${name}@example.test` } }, { accessToken: name, refreshToken: name });
    await act(async () => { await loadAccounts(); openLibrary(id); });
    return accountsNow()!.libraries.find(library => library.id === id)!;
  }

  beforeEach(() => {
    [says, asked, page, went, leads] = [{}, [], <NotificationsPage />, [], {}];
    [preview, comments] = [{ ok: false, reason: "unreachable" }, {}];
    phone.went.length = 0;
    phone.fetch = async (address, init) => {
      const url = new URL(address), headers = new Headers(init.headers), name = url.hostname.split(".")[0]!, person = headers.get("cookie")?.split("=")[1];
      const json = (value: unknown, status = 200, more = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "reslope-account": headers.get("reslope-account") ?? "", ...more } });
      if (url.pathname === "/api/v1/auth/app-session") return json({ account: { id: name }, expiresAt: Date.now() + 1e6 }, 200, { "set-cookie": `${url.protocol === "https:" ? "__Host-" : ""}reslope_session=${name}; Path=/` });
      if (url.pathname === "/oauth/token") return says[name] === "ended" ? json({ error: "invalid_grant" }, 400) : json({ access_token: name, refresh_token: name, expires_in: 3600 });
      if (url.pathname === "/api/v1/auth/me") return json({ user: person ? { id: person } : null });
      const lead = url.pathname.match(/^\/api\/v1\/notifications\/(.+)$/)?.[1];
      if (lead) {
        asked.push(`${person} ${name} ${lead}`);
        const said = await leads[lead];
        if (said === undefined) throw new Error("No route");
        return typeof said === "number" ? json({ error: "No" }, said) : json(said);
      }
      if (url.pathname !== "/api/v1/notifications") return new Response(null, { status: 404 });
      asked.push(`${person} ${name}${url.search}${init.method === "POST" ? ` ${init.body}` : ""}`);
      if (init.method === "POST") return json({}, await (says[`${name} marks`] ?? says.marks) as number ?? 200);
      if (url.search === "?badge=1") return json({ hasUnread: says[name] }, says[name] === 503 ? 503 : 200);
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
    window.history.replaceState(null, "", "/");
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
      "Unread, Participant replied, 3 days ago, Text of c, Q3 revenue review · Northwind legal",
    ]);
    assert.deepEqual([...document.querySelectorAll("[role=heading]")].map(each => each.textContent), ["Inbox", "Today", "Earlier"]);
  });

  it("leaves out what cannot be opened or read, and lets no text turn or hide what is around it", async () => {
    const bad = "Mei\u202e\nTan", long = "x".repeat(900);
    says.team = all(item("a", { author: bad, excerpt: bad, siteTitle: bad }), { id: "b", available: false, createdAt: 5, readAt: null }, item("../c"), item("d", { createdAt: "now" }), "e", item("f", { author: long, excerpt: long, siteTitle: long, more: 1 }));
    const answer = await readNotices(await add("team"), undefined, new AbortController().signal);
    assert.deepEqual(answer.ok && answer.items.map(({ id, author, excerpt, title }) => [id, author, excerpt, title]), [["a", "Mei Tan", "Mei Tan", "Mei Tan"], ["f", long.slice(0, 60), long.slice(0, 240), long.slice(0, 500)]]);
  });

  it("asks each server as its own account, and for the next page by the last notice", async () => {
    const createdAt = Date.now();
    says.team = { ...all(item("a", { createdAt })), nextCursor: { time: 5, id: "a" } };
    says.studio = all(item("b", { createdAt }));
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

  const target = (more = {}) => ({ slug: "q3", title: "Q3 revenue review", scope: { siteId: "s", artifactId: "s", versionId: "v2", entry: { kind: "main" } }, filePath: "index.html", packagePaths: false, threadId: "t1", messageId: "m1", later: true, ...more });

  it("leads to the comment, in the artifact and as the account that the notice is of", async () => {
    says = { team: all(), studio: all(item("a")) };
    leads.a = target();
    const { id } = await add("studio");
    await add("team");
    await draw();
    await mail("Text of a");
    asked = [];
    await go();
    assert.deepEqual([asked, phone.went], [["studio studio a"], [`navigate ${JSON.stringify({ pathname: "/artifact/[slug]", params: { slug: "q3", title: "Q3 revenue review", version: "v2", thread: "t1", message: "m1", library: id, notice: "a" } })}`]]);
    assert.equal(accountsNow()!.current!.name, "team");
  });

  it("opens the whole message, which reads it, with its artifact at the end", async () => {
    const artifact = { slug: "q3", versionId: "v2", thumbnailVersion: "v2.p1" };
    says = { team: all(item("a", { excerpt: "@team@example.test Text of a", mentioned: true, versionNumber: 2, artifact }), item("b", { artifact: { slug: "../q3" }, versionNumber: "2" })), marks: 503 };
    const library = await add("team"), answer = await readNotices(library, undefined, new AbortController().signal);
    assert.deepEqual(answer.ok && answer.items.map(({ version, artifact }) => [version, artifact]), [[2, { slug: "q3", title: "Q3 revenue review", kind: "single", cover: "v2.p1" }], [undefined, undefined]]);
    await draw();
    asked = [];
    await mail("Text of a");
    assert.deepEqual([asked, unreadOnes()], [['team team {"id":"a"}'], ["Text of a", "Text of b"]]);
    for (const part of ["Mentioned you · 2 hours ago", "Text of a", "Version 2"]) assert.ok(text().includes(part), part);
    assert.ok(!text().includes("@team"));
    says.marks = 200;
    await mail("Text of b");
    assert.deepEqual([unreadOnes(), text().includes("Replied in a discussion you follow")], [["Text of a"], true]);
    // What was read already is not marked again.
    asked = [];
    await mail("Text of b");
    assert.deepEqual(asked, []);
  });

  it("closes the message when its account is signed out", async () => {
    says.team = all(item("a"));
    const { id } = await add("team");
    await add("studio");
    await draw();
    await mail("Text of a");
    await act(async () => { await signOut(id); await settled(); });
    assert.deepEqual([phone.went, text().includes("Text of a")], [["dismissTo /notifications"], false]);
  });

  it("goes nowhere with an answer that is none", async () => {
    says.team = all(item("a"));
    await add("team");
    await draw();
    await mail("Text of a");
    for (const wrong of [target({ slug: "../q3" }), target({ threadId: "" }), target({ scope: { versionId: "v2" } }), { slug: "q3" }, 500]) {
      leads.a = wrong;
      await go();
      assert.match(text(), /The server had a problem/);
    }
    delete leads.a;
    await go();
    assert.match(text(), /No answer from team/);
    assert.deepEqual([phone.went, rows().length], [[], 1]);
  });

  it("takes a row away that cannot be opened any more, and only that one", async () => {
    says.team = all(item("a"), item("b"));
    leads.a = 404;
    await add("team");
    await draw();
    await mail("Text of a");
    await go();
    assert.match(text(), /You can’t open this discussion any more/);
    assert.deepEqual([rows().length, text().includes("Text of b"), phone.went], [1, true, []]);
    // The next list of the server says what there is.
    await act(async () => { lists.list.refreshControl!.props.onRefresh!(); await settled(); });
    assert.equal(rows().length, 2);
  });

  for (const how of ["the app goes away", "another page opens"]) it(`opens nothing by itself later if ${how} meanwhile`, async () => {
    const late = Promise.withResolvers<unknown>(), busy = () => document.querySelector("[role=progressbar]");
    leads.a = late.promise;
    says.team = all(item("a"));
    await add("team");
    await draw();
    await mail("Text of a");
    await go();
    assert.ok(busy());
    const turn = (value: string) => act(async () => { Object.defineProperty(document, "visibilityState", { value, configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); await settled(); });
    if (how === "the app goes away") await turn("hidden");
    else await act(async () => { window.dispatchEvent(new window.Event("leave")); });
    await turn("visible");
    late.resolve(target());
    await act(settled);
    assert.deepEqual([phone.went, busy(), rows().length], [[], null, 1]);
    assert.ok(!/No answer|had a problem/.test(text()));
  });

  const link = (more = {}) => target({ scope: { siteId: "s", artifactId: "s", versionId: "v2", entry: { kind: "share", shareId: "x1", ...more } } });

  it("leads to the discussion of a share link too, and says which one it is", async () => {
    says.team = all(item("a", { shared: true, shareLabel: "Northwind legal" }));
    leads.a = link();
    const { id } = await add("team");
    await draw();
    await mail("Text of a");
    await go();
    assert.deepEqual([went, phone.went], [[], [`navigate ${JSON.stringify({ pathname: "/artifact/[slug]", params: { slug: "q3", title: "Q3 revenue review", version: "v2", thread: "t1", message: "m1", library: id, notice: "a", link: "x1", site: "s", file: "index.html", name: "Northwind legal" } })}`]]);
  });

  it("asks there only for the comments of that link", async () => {
    const { id } = await add("team"), scopes: unknown[] = [];
    page = <ArtifactScreen />;
    preview = { ok: true, address: { url: "https://team.example.test/api/preview/q3~local/", versionId: "v2", binding: "local", expiresAt: Date.now() + 5e5 } };
    comments.access = async scope => { scopes.push(scope); throw Object.assign(new Error("Gone"), { status: 404 }); };
    comments.who = async () => { throw new Error("A guest may not ask for that"); };
    window.history.replaceState(null, "", `/?slug=q3&title=Q3&version=v2&library=${id}&notice=a&thread=t1&message=m1&link=x1&site=s&file=index.html&name=Northwind`);
    await draw();
    await act(async () => { webView.told.onLoad!({} as never); await settled(); });
    window.history.replaceState(null, "", "/");
    assert.deepEqual(scopes, [{ siteId: "s", versionId: "v2", entry: { kind: "share", shareId: "x1" } }]);
    assert.match(text(), /You can’t open this discussion any more/);
  });

  it("opens one from a share link in the browser if the app does not know where it leads", async () => {
    says.team = all(item("a", { shared: true }));
    leads.a = target({ scope: { siteId: "s", versionId: "v2", entry: { kind: "room", roomId: "x1" } } });
    await add("team");
    await draw();
    await mail("Text of a");
    await go();
    assert.deepEqual([went, phone.went], [["https://team.example.test/notifications/a"], []]);
    leads.a = 404;
    await go();
    assert.deepEqual([went.length, phone.went, rows().length], [1, [], 0]);
    assert.match(text(), /You can’t open this discussion any more/);
  });

  it("shows one as read once the server knows, and only that one of that account", async () => {
    says = { team: all(item("a")), studio: all(item("a")), marks: 500 };
    const library = await add("studio");
    await add("team");
    await draw();
    const unread = () => rows().filter(row => row!.startsWith("Unread")).map(row => row!.split(" · ").at(-1)).sort();
    await act(async () => { assert.equal(await readNotice(library, { id: "a" }), false); });
    assert.deepEqual([unread(), asked.at(-1)], [["studio", "team"], 'studio studio {"id":"a"}']);
    says.marks = 200;
    await act(async () => { assert.equal(await readNotice(library, { id: "a" }), true); });
    assert.deepEqual(unread(), ["team"]);
  });

  const unreadOnes = () => rows().filter(row => row!.startsWith("Unread")).map(row => row!.match(/Text of \w+/)![0]);

  it("marks a row as read when it is swiped to the right, or with a screen reader", async () => {
    says.team = all(item("a"), item("b"), item("c", { readAt: 1 }));
    await add("team");
    await draw();
    asked = [];
    const swipe = (id: string) => act(async () => { document.querySelector(`[aria-label*="Text of ${id}"]`)!.parentElement!.parentElement!.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })); await settled(); });
    await swipe("b");
    await swipe("c");
    assert.deepEqual([asked, unreadOnes()], [['team team {"id":"b"}'], ["Text of a"]]);
    says.marks = 503;
    await swipe("a");
    assert.match(text(), /team didn’t mark it as read/);
    says.marks = 200;
    const row = rows().find(label => label?.includes("Text of a"));
    assert.ok(row);
    await act(async () => { cardActions[row]!.choose("Mark as read"); await settled(); });
    assert.deepEqual([unreadOnes(), phone.went], [[], []]);
  });

  it("marks all as read up to the newest that is in the list, and says who did not hear it", async () => {
    const [newest, older] = [Date.now() - hour, Date.now() - 3 * hour];
    says = { team: all(item("a", { createdAt: newest, readAt: 1 }), item("b", { createdAt: older }), item("c", { createdAt: older - 1 })), studio: all(item("d", { createdAt: newest })), lab: all(item("e", { readAt: 1 })), print: all(item("f", { createdAt: older - 2 })), "studio marks": 503, "print marks": 503 };
    for (const name of ["studio", "lab", "print", "team"]) await add(name);
    await draw();
    asked = [];
    await press("Mark all as read");
    assert.deepEqual([asked.sort(), unreadOnes()], [[`print print {"through":${older - 2}}`, `studio studio {"through":${newest}}`, `team team {"through":${older}}`], ["Text of d", "Text of f"]]);
    assert.match(text(), /studio didn’t mark them as read/);
    asked = [];
    says["studio marks"] = says["print marks"] = 200;
    await press("Try again");
    assert.equal(asked.length, 1);
    await press("Try again");
    assert.deepEqual([asked.sort(), unreadOnes(), text().includes("didn’t mark"), text().includes("Mark all")], [[`print print {"through":${older - 2}}`, `studio studio {"through":${newest}}`], [], false, false]);
  });

  it("leaves one unread that came while the others were marked", async () => {
    const a = item("a");
    says.team = all(a);
    await add("team");
    await draw();
    let late!: (said: unknown) => void;
    says.team = new Promise(resolve => { late = resolve; });
    await act(async () => { lists.list.refreshControl!.props.onRefresh!(); await settled(); });
    await press("Mark all as read");
    await act(async () => { late(all(item("b", { createdAt: Date.now() - hour }), a)); await settled(); });
    assert.deepEqual([rows().length, unreadOnes(), text().includes("didn’t mark")], [2, ["Text of b"], false]);
  });

  it("does not bring a row back that is gone, when the server marks it as read later", async () => {
    const late = Promise.withResolvers<number>();
    says = { team: all(item("a"), item("b")), marks: late.promise };
    leads.a = 404;
    const library = await add("team");
    await draw();
    const marks = readNotice(library, { id: "a" });
    await mail("Text of a");
    await go();
    late.resolve(200);
    await act(async () => { assert.equal(await marks, true); });
    assert.deepEqual(rows().map(row => row!.includes("Text of b")), [true]);
  });

  it("takes the row away also if the thread is gone once the artifact is open", async () => {
    says.team = all(item("a"), item("b"));
    const { id } = await add("team");
    page = <><NotificationsPage /><ArtifactScreen /></>;
    preview = { ok: true, address: { url: "https://team.example.test/api/preview/q3~local/", versionId: "v2", binding: "local", expiresAt: Date.now() + 5e5 } };
    comments.thread = async () => { throw Object.assign(new Error("Gone"), { status: 404 }); };
    window.history.replaceState(null, "", `/?slug=q3&title=Q3&version=v2&library=${id}&notice=a&thread=t1&message=m1`);
    await draw();
    await act(async () => { webView.told.onLoad!({} as never); await settled(); });
    window.history.replaceState(null, "", "/");
    assert.match(text(), /You can’t open this discussion any more/);
    assert.deepEqual([text().includes("Text of a"), text().includes("Text of b")], [false, true]);
  });

  it("opens the artifact as the notice's account, whatever library is open, and goes back when that has ended", async () => {
    const { id } = await add("studio");
    await add("team");
    page = <ArtifactScreen />;
    window.history.replaceState(null, "", `/?slug=q3&title=Q3&version=v2&library=${id}&notice=a&thread=t1&message=m1`);
    await draw();
    assert.deepEqual([went, phone.went, asked], [[`q3 v2 of ${id}`], [], []]);
    await act(async () => { await signOut(id); await settled(); });
    assert.deepEqual(phone.went, ["dismissTo /notifications"]);
    phone.went.length = 0;
    setAllowsHttp(true);
    const { id: open } = await add("lab", "http");
    await act(async () => root.render(null));
    window.history.replaceState(null, "", `/?slug=q3&title=Q3&version=v2&library=${open}&notice=a&thread=t1&message=m1`);
    await draw();
    assert.deepEqual(phone.went, []);
    await act(async () => { setAllowsHttp(false); await settled(); });
    assert.deepEqual(phone.went, ["dismissTo /notifications"]);
    window.history.replaceState(null, "", "/");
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
    await press("Inbox");
    assert.deepEqual(phone.went, ["navigate /notifications"]);
    await add("lab", "http");
    await draw();
    assert.equal(document.querySelector("[aria-label=Inbox]"), null);
  });

  it("has a dot on the bell while any account has something unread, and asks each once a minute", async () => {
    const { setInterval, clearInterval } = globalThis, turns = new Map<number, () => void>();
    globalThis.setInterval = ((run: () => void, ms: number) => ms === 60_000 ? turns.set(1, run) && 1 : setInterval(run, ms)) as typeof setInterval;
    globalThis.clearInterval = ((id: number) => { if (!turns.delete(id)) clearInterval(id); }) as typeof clearInterval;
    const minute = () => act(async () => { turns.get(1)!(); await settled(); }), bell = () => document.querySelector("[aria-label^=Inbox]")!.getAttribute("aria-label");
    const show = (value: string) => { Object.defineProperty(document, "visibilityState", { value, configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); };
    try {
      page = <Start />;
      says = { team: false, studio: true };
      await add("lab", "http");
      await add("studio");
      await add("team");
      await draw();
      assert.deepEqual([asked.sort(), bell()], [["studio studio?badge=1", "team team?badge=1"], "Inbox, unread"]);
      says.studio = 503;
      await minute();
      assert.equal(bell(), "Inbox, unread");
      for (const studio of [false, "yes"]) {
        says = { team: false, studio };
        await minute();
        assert.equal(bell(), "Inbox");
      }
      asked = [];
      await act(async () => { show("hidden"); turns.get(1)!(); await settled(); });
      assert.deepEqual(asked, []);
      says.studio = true;
      await act(async () => { show("visible"); await settled(); });
      assert.deepEqual([asked.length, bell()], [2, "Inbox, unread"]);
      says = { team: false, studio: false, lab: true };
      await act(async () => { setAllowsHttp(true); await settled(); });
      assert.equal(bell(), "Inbox, unread");
      await act(async () => { setAllowsHttp(false); await settled(); });
      assert.equal(bell(), "Inbox");
      await act(async () => { window.dispatchEvent(new window.Event("leave")); });
      assert.equal(turns.size, 0);
    } finally { show("visible"); setAllowsHttp(false); Object.assign(globalThis, { setInterval, clearInterval }); }
  });
});
