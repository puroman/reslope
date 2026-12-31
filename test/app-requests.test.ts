import { createArtifactClient } from "@reslope/client";
import { createRequests, RequestError, type SessionCookie } from "@reslope/connections/requests";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { rbacQuery } from "@/lib/db";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { readEntered, whyNotEntered } from "../apps/mobile/src/passcode-answer";
import { appServers, installApp, installServer, platform, secrets, sent, stack, type Person, type Sent } from "./fixtures/app-servers";

appServers();

const kinds = ["desktop", "phone"] as const;
type Kind = typeof kinds[number];
type Server = ReturnType<typeof installServer>;

/** The desktop's network keeps cookies for each connection. The phone's has none, so the module keeps them in a secret store. */
function install(kind: Kind) {
  const app = installApp(), kept = new Map<string, SessionCookie>(), inits: (RequestInit & { url: string })[] = [];
  const network = {
    send(id: string, url: string, init: RequestInit) {
      inits.push({ url, ...init });
      return (kind === "desktop" ? app.accountFetch(id) : stack(id))(url, init) as Promise<Response>;
    },
    ...(kind === "phone" && { cookies: {
      async read(id: string) { return kept.get(id) ?? null; },
      async write(id: string, cookie: SessionCookie) { kept.set(id, cookie); },
      async remove(id: string) { kept.delete(id); },
    } }),
  };
  const restart = () => createRequests({ connections: app.connections, signIn: app, network });
  return { app, kept, inits, network, restart, requests: restart() };
}

async function one(kind: Kind, baseUrl = "https://one.example.org", older = false) {
  const server = Object.assign(installServer(baseUrl), { older }), installed = install(kind);
  const ada = await server.person("Ada"), { id } = await installed.app.connect(ada);
  const fetch = installed.requests.fetchFor(id), read = () => fetch(baseUrl + "/api/v1/feed");
  return { server, ada, id, fetch, read, ...installed };
}

const count = (path: string, method?: string) => sent.filter(item => item.path === path && (!method || item.method === method)).length;
const openings = () => count("/api/v1/auth/app-session", "POST");
const questions = () => sent.filter(({ owner, path }) => owner !== "app" && path === "/api/v1/auth/me").length;
const json = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data), headers: { "content-type": "application/json" } });
const endSessions = (person: Person) => person.server.inside(() =>
  rbacQuery("UPDATE sessions SET revoked_at=$1 WHERE user_id=$2 AND grant_id IS NOT NULL", [Date.now(), person.id]));
const owners = (server: Server, title: string) => server.inside(async () =>
  (await rbacQuery("SELECT owner_id FROM sites WHERE title=$1", [title])).map(row => row.owner_id));
const publication = (title: string): RequestInit => ({ method: "post", headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "paste", html: "<p>Transect A</p>", title }) });
const failure = (work: Promise<unknown>) => work.then(() => "no failure", error => {
  if (!(error instanceof RequestError)) throw error;
  return { ...error.failure, unconfirmed: error.unconfirmed };
});
const because = (reason: string, unconfirmed = false) => ({ ok: false, reason, unconfirmed });
const on = (path: string, fault: Response | "undelivered" | "lost" | "silent" | "redirected", method?: string) => (request: Sent) =>
  request.path === path && (!method || request.method === method) ? fault instanceof Response ? fault.clone() : fault : undefined;
/** Holds something until `open` is called. `reached` says that it got there. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { open: () => open(), reached: false, async pass() { this.reached = true; await opened; } };
}
/** Until the condition holds, for a step inside a call that has not answered yet. */
async function when(condition: () => boolean) {
  for (let i = 0; !condition(); i++) {
    if (i > 2000) throw new Error("Nothing happened");
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

/** Every credential went only to the server that gave it out, on behalf of the person it is for. */
function expectNoLeak(people: Map<string, string>) {
  let seen = 0;
  for (const { server, owner, headers, body, path } of sent) {
    const text = JSON.stringify([...headers]) + decodeURIComponent(body) + path;
    for (const [secret, origin] of secrets) {
      if (!text.includes(secret)) continue;
      seen++;
      expect(server).toBe(origin.server);
      if (owner !== "app") expect(people.get(owner)).toBe(origin.person);
    }
  }
  expect(seen).toBeGreaterThan(0);
}

describe.each(kinds.flatMap(kind => [[kind, false], [kind, true]] as const))("%s, older server: %s", (kind, older) => {
  const start = () => one(kind, undefined, older);

  it("answers what depends on the person in full after the session has ended", async () => {
    const { server, ada, fetch, app } = await start(), api = server.baseUrl + "/api/v1/";
    const send = async (path: string, init?: RequestInit) => {
      const answer = await fetch(api + path, init), text = await answer.text();
      expect(answer.ok, path + text).toBe(true);
      return JSON.parse(text);
    };
    const { slug } = await send("artifacts", publication("Zebrafish"));
    await send(`artifacts/${slug}/tags`, json("PUT", { tags: ["zebrafish"] }));
    const { token } = await send(`artifacts/${slug}/shares`, json("POST", { policy: "login" }));
    const scope = { folderId: null, enabled: true, policy: { audience: "private", comments: true } };
    await send("me/sharing/scopes", json("POST", { ...scope, confirmation: (await send("me/sharing/scopes", json("POST", scope))).confirmation }));
    const collection = (await send("me/sharing/scopes")).url.split("/").pop();
    await server.inside(async () => {
      await flushAfterResponseForTests();
      const now = Date.now(), later = now + 600_000;
      await rbacQuery(`INSERT INTO package_jobs (version_id,owner_key,title,payload,state,stage,processed,total,lease_until,available_at,created_at,expires_at)
        VALUES ('fixture',$1,'Survey','{}','processing','extracting',2,4,$2,$2,$3,$2)`, ["u:" + ada.id, later, now]);
    });
    const approval = new URL((await app.start(server.baseUrl)).address).search;
    for (const [path, pick, expected] of [
      ["search?q=zebrafish", answer => answer.results.length, 1],
      ["tags", answer => answer.tags.length, 1],
      ["shares/" + token, answer => answer.kind, "read"],
      ["collections/" + collection, answer => [answer.state, answer.items.length], ["ready", 1]],
      ["uploads/jobs", answer => answer.jobs.length, 1],
      ["oauth/authorize" + approval, answer => answer.kind, "consent"],
      ["auth/me?controls=feed", answer => answer.user?.id, ada.id],
      ["artifacts/" + slug, answer => answer.title, "Zebrafish"],
    ] as [string, (answer: any) => unknown, unknown][]) {
      expect(pick(await send(path)), path).toEqual(expected);
      await endSessions(ada);
      expect(pick(await send(path)), path + " after the end").toEqual(expected);
    }
  });

  it("publishes once and for the right person after the session has ended", async () => {
    const { server, ada, fetch } = await start(), address = server.baseUrl + "/api/v1/artifacts";
    // Without a session this server would take the artifact from an anonymous visitor.
    await fetch(address, publication("First"));
    await endSessions(ada);
    expect((await fetch(address, publication("Second"))).status).toBe(200);
    expect([await owners(server, "First"), await owners(server, "Second")]).toEqual([[ada.id], [ada.id]]);
    expect(sent.filter(({ path, method }) => path === "/api/v1/artifacts" && method === "POST").map(({ status }) => status)).toEqual(older ? [200, 200] : [200, 401, 200]);
  });

  it("opens exactly one session for 20 requests at once on an ended one", async () => {
    const { ada, read } = await start();
    expect((await read()).status).toBe(200);
    await endSessions(ada);
    const answers = await Promise.all(Array.from({ length: 20 }, read));
    expect(answers.map(answer => answer.status)).toEqual(Array(20).fill(200));
    expect(openings()).toBe(2);
    // The browser's own cookie store adds the ended one. The module sends the token alone.
    if (kind === "phone") expect(sent.filter(request => request.path === "/api/v1/auth/app-session").map(({ headers }) => headers.get("cookie"))).toEqual([null, null]);
  });

  it("asks who is signed in only before the first request, unless the server ignores the account", async () => {
    const { server, ada, fetch, read } = await start();
    await read();
    await fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"));
    await read();
    expect(questions()).toBe(older ? 3 : 1);
    // As after an update of the server, and after its return to the older release.
    server.older = !older;
    for (let i = 0; i < 3; i++) await read();
    expect(questions()).toBe(older ? 4 : 3);
    await endSessions(ada);
    expect((await (await read()).json()).viewer.userId).toBe(ada.id);
  });
});

describe.each(kinds)("%s", kind => {
  it.each(["busy", "lost"] as const)("asks again after an answer that names nobody: %s", async fault => {
    const { server, ada, fetch, read } = await one(kind);
    await read();
    // The server goes back to an older release, and this request falls into the change.
    server.older = true;
    server.fault = on("/api/v1/feed", fault === "lost" ? "lost" : new Response("{}", { status: 429 }));
    expect(await failure(read())).toMatchObject({ reason: fault === "lost" ? "offline" : "busy" });
    server.fault = undefined;
    await endSessions(ada);
    await fetch(server.baseUrl + "/api/v1/artifacts", publication("After"));
    expect(await owners(server, "After")).toEqual([ada.id]);
  });

  it("carries the shared client, also on a server under a path", async () => {
    const { server, ada, id, fetch, inits } = await one(kind, "https://two.example.org/team");
    const client = createArtifactClient({ baseUrl: server.baseUrl, fetch });
    expect((await client.feed()).viewer.userId).toBe(ada.id);
    expect((await client.browserAccount()).user?.id).toBe(ada.id);
    const { slug } = await (await fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"))).json();
    expect(await client.artifact(slug)).toMatchObject({ slug, title: "Dunes" });
    expect(openings()).toBe(1);
    // Only a write says where it comes from, and the opening of a session is refused if it does.
    const own = sent.filter(request => request.owner === id);
    expect(own.filter(({ headers }) => headers.has("origin")).map(({ method, path, headers }) => [method, path, headers.get("origin")]))
      .toEqual([["POST", "/api/v1/artifacts", "https://two.example.org"]]);
    expect(own.filter(({ headers }) => headers.has("authorization")).map(({ headers }) => headers.get("cookie"))).toEqual([null]);
    expect(new Set(inits.map(init => init.redirect))).toEqual(new Set(["error"]));
    expect(new Set(inits.map(init => init.credentials))).toEqual(new Set([kind === "phone" ? "omit" : "include"]));
  });

  it("repeats a read that arrives with the old session after a new one was opened", async () => {
    const { server, ada, fetch, read } = await one(kind);
    await read();
    await endSessions(ada);
    let release = () => {};
    server.fault = request => request.path === "/api/v1/me/pins" ? new Promise<void>(resolve => { release = resolve; }) : undefined;
    const slow = fetch(server.baseUrl + "/api/v1/me/pins");
    await when(() => count("/api/v1/me/pins") === 1);
    await read();
    server.fault = undefined;
    release();
    expect((await slow).status).toBe(200);
    expect(openings()).toBe(2);
  });

  it("tells an ended session from a refusal, also where the server says 404", async () => {
    const { server, ada, fetch } = await one(kind);
    const { slug } = await (await fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"))).json();
    const address = server.baseUrl + "/api/v1/artifacts/" + slug;
    await endSessions(ada);
    expect((await fetch(address)).status).toBe(200);
    expect(openings()).toBe(2);
    expect((await fetch(server.baseUrl + "/api/v1/artifacts/missing")).status).toBe(404);
    expect((await fetch(server.baseUrl + "/api/v1/admin/overview")).status).toBe(401);
    expect(openings()).toBe(2);
    expect([count("/api/v1/artifacts/missing"), count("/api/v1/admin/overview")]).toEqual([1, 1]);
  });

  it("repeats a refused request only once, and nothing that was refused otherwise", async () => {
    const { server, fetch, read } = await one(kind);
    const refuse = (body: object, status = 401) => { server.fault = request => /feed$|artifacts$/.test(request.path) ? Response.json(body, { status }) : undefined; };
    const publish = () => fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"));
    refuse({ code: "session_ended" });
    expect([(await read()).status, await (await publish()).json()]).toEqual([401, { code: "session_ended" }]);
    expect([count("/api/v1/feed"), count("/api/v1/artifacts"), openings()]).toEqual([2, 2, 1]);
    for (const [body, status] of [[{}, 401], [{ code: "unauthorized" }, 401], [{ code: "session_ended" }, 403], [{}, 404]] as const) {
      refuse(body, status);
      sent.length = 0;
      expect([(await read()).status, (await publish()).status]).toEqual([status, status]);
      expect([count("/api/v1/feed"), count("/api/v1/artifacts")]).toEqual([1, 1]);
    }
  });

  it("names the person in every request with the session, and in no other", async () => {
    const { server, ada, id, fetch, read } = await one(kind);
    await read();
    await fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"));
    await fetch(server.baseUrl + "/api/v1/instance", { credentials: "omit" });
    expect(sent.filter(({ owner }) => owner === id).map(({ path, headers }) => [path, headers.get(ACCOUNT_HEADER)])).toEqual([
      ["/api/v1/auth/me", null], ["/api/v1/auth/app-session", null], ["/api/v1/feed", ada.id], ["/api/v1/artifacts", ada.id], ["/api/v1/instance", null]]);
  });

  it("does not repeat a write whose answer got lost, and says so", async () => {
    const { server, ada, fetch, read } = await one(kind);
    for (const fault of ["lost", "redirected"] as const) {
      server.fault = on("/api/v1/artifacts", fault);
      expect(await failure(fetch(server.baseUrl + "/api/v1/artifacts", publication(fault)))).toEqual(because("offline", true));
      expect(await owners(server, fault)).toEqual([ada.id]);
    }
    server.fault = on("/api/v1/feed", "lost");
    expect(await failure(read())).toEqual(because("offline"));
  });

  it("does not repeat a stream, and says that nothing was done", async () => {
    const { server, ada, fetch, read } = await one(kind), { body, ...init } = publication("Stream");
    const publish = () => fetch(server.baseUrl + "/api/v1/artifacts", { ...init, body: new Blob([body as string]).stream(), duplex: "half" } as RequestInit);
    await read();
    await endSessions(ada);
    expect(await failure(publish())).toEqual(because("session-ended"));
    expect([count("/api/v1/artifacts"), await owners(server, "Stream")]).toEqual([1, []]);
    expect([(await publish()).status, await owners(server, "Stream")]).toEqual([200, [ada.id]]);
  });

  it("marks every failure after a write was sent, and none of a read", async () => {
    const { server, ada, fetch, network, read } = await one(kind), { send } = network;
    const after = (change: (answer: Response) => Response) => {
      network.send = async (...request) => {
        const answer = await send(...request);
        return /feed$|artifacts$/.test(request[1]) ? change(answer) : answer;
      };
    };
    const busy = () => Response.json({}, { status: 429, headers: { "retry-after": "7" } });
    const publish = (title: string, signal?: AbortSignal) => failure(fetch(server.baseUrl + "/api/v1/artifacts", { ...publication(title), signal }));
    after(busy);
    expect([await publish("Busy"), await failure(read())]).toEqual([{ ...because("busy", true), retryAfter: 7 }, { ...because("busy"), retryAfter: 7 }]);
    after(() => Object.defineProperty(busy(), "redirected", { value: true }));
    expect([await publish("Moved"), await failure(read())]).toEqual([because("offline", true), because("offline")]);
    const stop = new AbortController();
    after(answer => { stop.abort(); return answer; });
    expect(await publish("Cancelled", stop.signal)).toEqual(because("cancelled", true));
    for (const title of ["Busy", "Moved", "Cancelled"]) expect(await owners(server, title)).toEqual([ada.id]);
  });

  it("does not call a refused write uncertain when it is ended before the repeat", async () => {
    const { server, ada, fetch, read } = await one(kind), stop = new AbortController(), reason = new Error("Left the screen"), held = gate();
    await read();
    await endSessions(ada);
    server.fault = async request => { if (request.path === "/api/v1/auth/me") await held.pass(); };
    const publish = expect(fetch(server.baseUrl + "/api/v1/artifacts", { ...publication("Dunes"), signal: stop.signal })).rejects.toBe(reason);
    await when(() => held.reached);
    stop.abort(reason);
    await publish;
    held.open();
    expect([count("/api/v1/artifacts"), await owners(server, "Dunes")]).toEqual([1, []]);
  });

  it("serves nobody else when another person takes the connection over", async () => {
    const { app, server, read, kept, id, ada } = await one(kind), { openSession } = app, held = gate();
    const ben = await server.person("Ben"), other = await app.connect(ben);
    app.openSession = async (...call) => {
      if (!held.reached) await held.pass();
      return openSession(...call);
    };
    const pending = failure(read());
    await when(() => held.reached);
    await app.connections.replaceTokens(id, (await app.connections.readTokens(other.id))!, other.account);
    held.open();
    expect(await pending).toEqual(because("signed-out"));
    expect([count("/api/v1/feed"), [...kept.values()].some(({ subject }) => subject === ada.id)]).toEqual([0, false]);
    expect((await (await read()).json()).viewer.userId).toBe(ben.id);
  });

  it("ends the opening of a session at sign-out, so that it leaves no cookie behind", async () => {
    const { app, server, id, read, requests, kept, inits } = await one(kind), { handle } = server, held = gate();
    // The server has opened the session, but its answer is still on the way. The server cannot be told of the sign-out.
    server.handle = async request => {
      const reply = await handle(request);
      if (request.url.endsWith("/app-session")) await held.pass();
      return reply;
    };
    server.fault = on("/oauth/revoke", "undelivered");
    const pending = failure(read());
    await when(() => held.reached);
    expect(await requests.signOut(id)).toEqual({ ok: true, value: { endedOnServer: false } });
    expect(await pending).toEqual(because("signed-out"));
    expect(inits.find(({ url }) => url.endsWith("/app-session"))?.signal?.aborted).toBe(true);
    app.jars.clear();
    held.open();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect([app.jars.get(id)?.size ?? 0, kept.size, count("/api/v1/feed")]).toEqual([0, 0, 0]);
  });

  it("is done with sign-out only when the opening has ended", async () => {
    const { id, read, requests, network } = await one(kind), { send } = network, held = gate(), ending = gate();
    // It takes a while to end.
    network.send = async (...request) => {
      if (!request[1].endsWith("/app-session")) return send(...request);
      await held.pass();
      await ending.pass();
      throw new TypeError("Ended");
    };
    const pending = failure(read());
    await when(() => held.reached);
    let done = false;
    const leaving = requests.signOut(id).then(() => { done = true; });
    held.open();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect([await pending, done]).toEqual([because("signed-out"), false]);
    ending.open();
    await leaving;
  });

  it("shares one sign-out, and keeps a sign-in that was begun after it", async () => {
    const { app, network, id, requests, ada, read, kept } = await one(kind), { send } = network, held = gate();
    network.send = async (...request) => {
      if (!held.reached) await held.pass();
      return send(...request);
    };
    const pending = failure(read());
    await when(() => held.reached);
    const leaving = [requests.signOut(id), requests.signOut(id)], entering = app.connect(ada, { connectionId: id });
    held.open();
    expect(await pending).toEqual(because("signed-out"));
    expect((await entering).id).toBe(id);
    expect(await Promise.all(leaving)).toEqual(Array(2).fill({ ok: true, value: { endedOnServer: true } }));
    expect(count("/oauth/revoke")).toBe(1);
    expect((await (await read()).json()).viewer.userId).toBe(ada.id);
    expect(kept.size).toBe(kind === "phone" ? 1 : 0);
  });

  it("keeps four accounts on two servers apart while they are used, signed out and removed", async () => {
    const { app, requests, kept } = install(kind), people: { person: Person; id: string }[] = [];
    for (const server of [installServer("https://one.example.org"), installServer("https://two.example.org/team")]) {
      for (const name of ["Ada", "Ben"]) {
        const person = await server.person(name);
        people.push({ person, id: (await app.connect(person)).id });
      }
    }
    const whose = async ({ person, id }: typeof people[number]) => {
      const answer = await requests.fetchFor(id)(person.server.baseUrl + "/api/v1/auth/me");
      return (await answer.json()).user?.id;
    };
    const mixed = async (list: typeof people) => {
      const calls = Array.from({ length: 6 }, () => list).flat();
      expect(await Promise.all(calls.map(whose))).toEqual(calls.map(({ person }) => person.id));
    };
    await mixed(people);
    await Promise.all(people.map(({ person }) => endSessions(person)));
    const write = ({ person, id }: typeof people[number]) =>
      requests.fetchFor(id)(person.server.baseUrl + "/api/v1/artifacts", publication("By " + person.id));
    await Promise.all([...people.map(write), ...people.map(({ id }) => app.connections.setCurrent(id))]);
    for (const { person } of people) expect(await owners(person.server, "By " + person.id)).toEqual([person.id]);

    const [first, second, third, last] = people;
    const running = failure(whose(first));
    const [out, , removed] = await Promise.all([requests.signOut(first.id), mixed([second, last]),
      requests.signOut(third.id).then(() => app.connections.remove(third.id))]);
    expect([out, removed]).toEqual([{ ok: true, value: { endedOnServer: true } }, undefined]);
    expect(await running).toEqual(because("signed-out"));
    for (const gone of [first, third]) expect(await failure(whose(gone))).toEqual(because("signed-out"));
    await mixed([second, last]);
    if (kind === "phone") expect([...kept.keys()].sort()).toEqual([second.id, last.id].sort());
    expectNoLeak(new Map(people.map(({ person, id }) => [id, person.id])));
  });

  it("sends nothing to another server that a redirect names", async () => {
    const { read, server } = await one(kind);
    installServer("https://two.example.org");
    await read();
    server.fault = on("/api/v1/feed", new Response(null, { status: 302, headers: { location: "https://two.example.org/api/v1/feed" } }));
    expect(await failure(read())).toEqual(because("offline"));
    server.fault = on("/api/v1/feed", "redirected");
    expect(await failure(read())).toEqual(because("offline"));
    expect(sent.filter(request => request.server !== server.baseUrl)).toEqual([]);
  });

  it("refuses other addresses and the caller's own credentials before it sends anything", async () => {
    const { fetch, server, inits } = await one(kind, "https://two.example.org/team");
    installServer("https://two.example.org/team2");
    for (const address of ["https://one.example.org/team/api/v1/feed", "http://two.example.org/team/api/v1/feed", "https://two.example.org/team2/api/v1/feed",
      "https://two.example.org/api/v1/feed", "https://two.example.org/team/../api/v1/feed", "https://two.example.org/team/%2e%2e/api/v1/feed",
      "https://ada@two.example.org/team/api/v1/feed", "https://two.example.org:444/team/api/v1/feed", "/team/api/v1/feed"]) {
      await expect(fetch(address), address).rejects.toThrow();
      await expect(fetch(address, { method: "POST" }), address).rejects.toThrow();
    }
    for (const name of ["Cookie", "Authorization", "Origin", ACCOUNT_HEADER]) {
      await expect(fetch(server.baseUrl + "/api/v1/feed", { headers: { [name]: "x" } })).rejects.toThrow("Leave out");
    }
    await expect(fetch(new Request(server.baseUrl + "/api/v1/feed"))).rejects.toThrow("not a Request");
    expect(inits).toEqual([]);
  });

  it("never lets the caller loosen redirects or credentials", async () => {
    const { fetch, server, inits } = await one(kind);
    await fetch(server.baseUrl + "/api/v1/feed", { redirect: "follow", credentials: "include" });
    expect(inits.at(-1)).toMatchObject({ redirect: "error", credentials: kind === "phone" ? "omit" : "include" });
    sent.length = 0;
    await fetch(server.baseUrl + "/api/v1/instance", { credentials: "omit" });
    expect(sent.map(({ path, headers }) => [path, headers.get("cookie")])).toEqual([["/api/v1/instance", null]]);
  });

  it("carries no session to another server under the same id", async () => {
    const { app, server, id, read, requests, restart, kept } = await one(kind);
    await read();
    const other = installServer("https://two.example.org"), list = await app.stores.store.read();
    await app.stores.store.write(list!.replaceAll(server.baseUrl, other.baseUrl));
    sent.length = 0;
    for (const { fetchFor } of [requests, restart()]) {
      await expect(fetchFor(id)(server.baseUrl + "/api/v1/feed")).rejects.toThrow("Request outside connection");
      expect(await failure(fetchFor(id)(other.baseUrl + "/api/v1/feed"))).toEqual(because("storage"));
      // The tokens are bound to their server too, so bring the entry of another one along.
      if (kind === "phone") expect(kept.get(id)?.baseUrl).toBe(server.baseUrl);
    }
    await app.stores.secrets.write(id, { baseUrl: other.baseUrl, tokens: { accessToken: "none", refreshToken: "none" } });
    for (const { fetchFor } of [requests, restart()]) expect(await failure(fetchFor(id)(other.baseUrl + "/api/v1/feed"))).toEqual({ ...because("signed-out"), ended: true });
    expect(sent.some(request => request.path === "/api/v1/auth/me")).toBe(true);
    expect(sent.map(({ headers }) => headers.get("cookie")).filter(Boolean)).toEqual([]);
  });

  it("keeps a good session when the app starts again", async () => {
    const { id, read, restart, server } = await one(kind);
    await read();
    expect((await restart().fetchFor(id)(server.baseUrl + "/api/v1/feed")).status).toBe(200);
    expect(openings()).toBe(1);
  });

  it("says that the server is too old, busy or out of reach", async () => {
    const { server, fetch, read } = await one(kind);
    server.fault = request => on("/api/v1/auth/app-session", new Response(null, { status: 404 }))(request)
      ?? on("/api/v1/instance", Response.json({ displayName: "Reslope", signInEnabled: true, apiVersions: ["1"], release: "0.3.0" }))(request);
    expect(await failure(read())).toEqual({ ...because("too-old"), release: "0.3.0" });
    server.fault = on("/api/v1/auth/app-session", new Response(null, { status: 429, headers: { "retry-after": "7" } }));
    expect(await failure(read())).toEqual({ ...because("busy"), retryAfter: 7 });
    server.fault = on("/api/v1/auth/me", "undelivered");
    expect(await failure(read())).toEqual(because("offline"));
    server.fault = undefined;
    await read();

    server.fault = on("/api/v1/feed", Response.json({}, { status: 429 }));
    expect(await failure(read())).toEqual({ ...because("busy"), retryAfter: 60 });
    server.fault = on("/api/v1/feed", new Response("<h1>Bad gateway</h1>", { status: 502, headers: { "content-type": "text/html" } }));
    expect(await failure(read())).toEqual(because("offline"));
    server.fault = on("/api/v1/artifacts", new Response(null, { status: 504 }));
    expect(await failure(fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes")))).toEqual(because("offline", true));
    server.fault = on("/api/v1/feed", Response.json({ code: "unavailable" }, { status: 503 }));
    expect(await (await read()).json()).toEqual({ code: "unavailable" });
  });

  it("names a sign-in that was ended on the server, and puts no secret in an error", async () => {
    const { server, ada, id, app, read } = await one(kind);
    await read();
    const tokens = await app.connections.readTokens(id);
    await platform.send(server.baseUrl + "/oauth/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: "reslope-app", token: tokens!.refreshToken! }).toString() });
    const error = await read().catch(error => error);
    expect(error.failure).toEqual({ ok: false, reason: "signed-out", ended: true });
    server.fault = on("/api/v1/auth/me", "undelivered");
    const text = [error, await read().catch(error => error)].map(item => String(item.stack) + JSON.stringify(item) + String(item.cause)).join();
    for (const secret of [...secrets.keys(), ada.email]) expect(text).not.toContain(secret);
  });

  it("ends a caller's request without disturbing the others", async () => {
    const { server, fetch, read, ada } = await one(kind);
    const stop = new AbortController(), reason = new Error("Left the screen");
    let release = () => {};
    server.fault = request => request.path === "/api/v1/auth/app-session" ? new Promise<void>(resolve => { release = resolve; }) : undefined;
    const mine = fetch(server.baseUrl + "/api/v1/feed", { signal: stop.signal }), other = read();
    await when(() => openings() === 1);
    stop.abort(reason);
    await expect(mine).rejects.toBe(reason);
    server.fault = undefined;
    release();
    expect((await other).status).toBe(200);
    expect(openings()).toBe(1);

    await expect(fetch(server.baseUrl + "/api/v1/artifacts", { ...publication("Never"), signal: stop.signal })).rejects.toBe(reason);
    server.fault = on("/api/v1/feed", "silent");
    const again = new AbortController(), silent = fetch(server.baseUrl + "/api/v1/feed", { signal: again.signal });
    const before = count("/api/v1/feed");
    await when(() => count("/api/v1/feed") > before);
    again.abort();
    await expect(silent).rejects.toMatchObject({ name: "AbortError" });
    expect([count("/api/v1/artifacts"), await owners(ada.server, "Never")]).toEqual([0, []]);
  });

  it("ends running requests at sign-out, and works again after a new sign-in", async () => {
    const { app, server, ada, id, fetch, read, requests, inits, kept } = await one(kind);
    await read();
    server.fault = request => request.path === "/api/v1/feed" || request.path === "/api/v1/artifacts" ? "silent" : undefined;
    const reading = failure(read()), withSignal = failure(fetch(server.baseUrl + "/api/v1/feed", { signal: new AbortController().signal }));
    const writing = failure(fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes")));
    await when(() => count("/api/v1/feed") === 3 && count("/api/v1/artifacts") === 1);
    const running = inits.filter(init => /feed$|artifacts$/.test(init.url)).slice(-3), leaving = requests.signOut(id);
    expect(await failure(read())).toEqual(because("signed-out"));
    expect(await Promise.all([reading, withSignal, writing])).toEqual([because("signed-out"), because("signed-out"), because("signed-out", true)]);
    expect(running.map(init => init.signal?.aborted)).toEqual([true, true, true]);
    expect(await leaving).toEqual({ ok: true, value: { endedOnServer: true } });
    expect(kept.size).toBe(0);
    app.jars.clear();

    server.fault = undefined;
    expect(await failure(read())).toEqual(because("signed-out"));
    expect((await app.connect(ada)).id).toBe(id);
    expect((await (await read()).json()).viewer.userId).toBe(ada.id);
  });

  it("refuses every request while it signs out, also the first one of the app", async () => {
    const { server, id, requests } = await one(kind);
    const leaving = requests.signOut(id);
    expect(await failure(requests.fetchFor(id)(server.baseUrl + "/api/v1/instance", { credentials: "omit" }))).toEqual(because("signed-out"));
    expect(await leaving).toMatchObject({ ok: true });
    expect(count("/api/v1/instance")).toBe(0);
  });
});

it("ends requests where the runtime cannot combine signals", async () => {
  const { server, id, fetch, requests } = await one("phone"), any = AbortSignal.any;
  Object.defineProperty(AbortSignal, "any", { configurable: true, writable: true, value: undefined });
  try {
    server.fault = on("/api/v1/feed", "silent");
    const stop = new AbortController(), call = (signal: AbortSignal) => fetch(server.baseUrl + "/api/v1/feed", { signal });
    const left = expect(call(stop.signal)).rejects.toMatchObject({ name: "AbortError" }), out = failure(call(new AbortController().signal));
    await when(() => count("/api/v1/feed") === 2);
    stop.abort();
    await left;
    await requests.signOut(id);
    expect(await out).toEqual(because("signed-out"));
  } finally { Object.defineProperty(AbortSignal, "any", { configurable: true, writable: true, value: any }); }
});

it("removes a cookie that was still being written at sign-out", async () => {
  const { id, read, requests, network, kept } = await one("phone"), { write } = network.cookies!;
  let release = () => {}, writing = false, written = false;
  network.cookies!.write = async (...entry) => {
    writing = true;
    await new Promise<void>(resolve => { release = resolve; });
    await write(...entry);
    written = true;
  };
  const running = failure(read());
  await when(() => writing);
  const leaving = requests.signOut(id);
  setTimeout(release, 20);
  expect(await leaving).toMatchObject({ ok: true });
  expect(await running).toEqual(because("signed-out"));
  await when(() => written);
  expect(kept.size).toBe(0);
});

it("finds the session in joined Set-Cookie lines, and opens another instead of using somebody else's", async () => {
  const { server, app, ada, id, network, kept, requests } = await one("phone"), { send } = network;
  network.send = async (...request) => {
    const answer = await send(...request), line = answer.headers.get("set-cookie");
    return new Response(answer.body, { status: answer.status, headers: line ? { "set-cookie": "other=1; Path=/, " + line + ", more=2; Path=/" } : {} });
  };
  const ben = await server.person("Ben");
  kept.set(id, { baseUrl: server.baseUrl, subject: ben.id, cookie: ben.headers.cookie });
  expect((await (await requests.fetchFor(id)(server.baseUrl + "/api/v1/feed")).json()).viewer.userId).toBe(ada.id);
  expect(kept.get(id)).toEqual({ baseUrl: server.baseUrl, subject: ada.id, cookie: expect.stringMatching(/^__Host-reslope_session=[\w-]+$/) });
  expect(sent.some(({ headers }) => headers.get("cookie")?.includes(ben.headers.cookie))).toBe(false);
  expect((await app.connections.get(id))?.account.subject).toBe(ada.id);
});

it("keeps the sign-in and the cookie of whoever comes while a sign-out waits for the secret store", async () => {
  const { app, read, id, network, kept, requests, ada } = await one("phone"), cookies = network.cookies!;
  const reading = gate(), { read: load, remove } = cookies;
  cookies.read = async key => { await reading.pass(); return load(key); };
  const pending = failure(read());
  await when(() => reading.reached);
  const leaving = requests.signOut(id);
  await app.connect(ada, { connectionId: id });
  reading.open();
  expect([await pending, await leaving]).toEqual([because("signed-out"), { ok: true, value: { endedOnServer: true } }]);
  await read();
  const removing = gate();
  let removals = 0;
  cookies.remove = async key => { if (removals++) await removing.pass(); return remove(key); };
  const first = requests.signOut(id), second = requests.signOut(id);
  await first;
  await app.connect(ada);
  await read();
  removing.open();
  await second;
  expect([kept.has(id), removals]).toEqual([true, 1]);
});

it.each(["joined", "hidden", "plain", "without expiresAt"] as const)("sends nothing without the cookie that the server takes: %s", async mode => {
  const { network, fetch, server, kept, id, ada } = await one("phone"), { send } = network;
  network.send = async (...request) => {
    const answer = await send(...request);
    if (!request[1].endsWith("/app-session")) return answer;
    const headers = new Headers(answer.headers), line = headers.get("set-cookie")!, body = await answer.json();
    headers.delete("set-cookie");
    if (mode === "joined") headers.set("set-cookie", "reslope_session=fixture; Path=/, " + line);
    if (mode === "plain") headers.set("set-cookie", line.replace("__Host-", ""));
    if (mode === "without expiresAt") { headers.set("set-cookie", line); delete body.expiresAt; }
    return Response.json(body, { headers });
  };
  const publish = () => fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"));
  if (mode === "hidden" || mode === "plain") {
    expect(await failure(publish())).toEqual(because("no-cookie"));
    expect([count("/api/v1/artifacts"), kept.size]).toEqual([0, 0]);
  } else {
    expect((await publish()).status).toBe(200);
    expect([await owners(server, "Dunes"), openings(), kept.get(id)?.cookie.split("=")[0]]).toEqual([[ada.id], 1, "__Host-reslope_session"]);
  }
});

it("takes the plain cookie name from a server without encryption", async () => {
  const { read, kept, id } = await one("phone", "http://localhost:4000");
  expect((await read()).status).toBe(200);
  expect(kept.get(id)?.cookie).toMatch(/^reslope_session=/);
});

it.each(["read", "write", "remove"] as const)("says when the secret store cannot %s", async broken => {
  const { id, read, requests, network } = await one("phone");
  network.cookies![broken] = async () => { throw new Error("Locked"); };
  if (broken === "remove") expect(await requests.signOut(id)).toEqual({ ok: false, reason: "storage" });
  else expect(await failure(read())).toEqual(because("storage"));
});

describe("the proof of an entered passcode", () => {
  afterEach(() => { vi.useRealTimers(); });

  const unlocking = (server: Server, slug = "dunes") => `${server.baseUrl}/api/v1/artifacts/${slug}/main-sharing/unlock`;
  const proof = (value: string, more = "Max-Age=43200", name = "__Host-ah_main_site_1") => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; ${more}; Secure`;
  /** The server's answer to a passcode, made up here. */
  const answer = (server: Server, cookie: string, status = 200) => {
    server.fault = request => request.path.endsWith("/unlock") ? Response.json({ ok: true }, { status, headers: { "set-cookie": cookie } }) : undefined;
  };
  /** The proofs that the next read carries beside the session. */
  async function carried(read: () => Promise<unknown>) {
    await read();
    const [session, ...proofs] = sent.at(-1)!.headers.get("cookie")!.split("; ");
    expect(session).toMatch(/reslope_session=/);
    return proofs.map(cookie => cookie.replace(/^(?:__Host-)?ah_main_/, ""));
  }
  async function phone(baseUrl?: string) {
    const all = await one("phone", baseUrl);
    return { ...all, enter: (init: RequestInit = {}, slug?: string) => all.fetch(unlocking(all.server, slug), { ...json("POST", { passcode: "K7M2PQ" }), ...init }), proofs: () => carried(all.read) };
  }

  it.each(["https://one.example.org", "https://one.example.org/team", "http://localhost:4000"])("opens the artifact until the passcode changes: %s", async baseUrl => {
    vi.stubEnv("RESLOPE_MODERATION", "off");
    const { server, fetch, kept, id } = await phone(baseUrl), ben = await server.person("Ben");
    const asBen = async (path: string, init: RequestInit) => {
      const reply = await server.handle(new Request(baseUrl + "/api/v1/artifacts" + path, { ...init, headers: { ...ben.headers, "content-type": "application/json" } }));
      expect(reply.status, path).toBe(200);
      return reply.json();
    };
    const { slug } = await asBen("", publication("Dunes"));
    const { passcode, revision } = await asBen(`/${slug}/main-sharing`, json("PUT", { action: "custom", policy: { audience: "passcode", comments: true } }));
    const enter = async (code: string) => (await fetch(unlocking(server, slug), json("POST", { passcode: code }))).status;
    const open = async () => (await fetch(`${baseUrl}/api/v1/artifacts/${slug}/preview-address`)).status;
    expect([await open(), await enter("WRONG1"), await open()]).toEqual([404, 403, 404]);
    expect([await enter(passcode), await open(), await enter("WRONG1"), await open()]).toEqual([200, 200, 403, 200]);
    const changed = await asBen(`/${slug}/main-sharing`, json("PUT", { action: "reset-passcode", expectedRevision: revision }));
    expect([await open(), await enter(changed.passcode), await open()]).toEqual([404, 200, 200]);
    expect(kept.get(id)?.cookie).toMatch(/^(?:__Host-)?reslope_session=[\w-]+$/);
  });

  it("comes with an answer of the server that the phone's page understands, as every other one", async () => {
    vi.stubEnv("RESLOPE_MODERATION", "off");
    const { server, fetch } = await phone(), ben = await server.person("Ben");
    const asBen = async (path: string, init: RequestInit) => (await server.handle(new Request(server.baseUrl + "/api/v1/artifacts" + path, { ...init, headers: { ...ben.headers, "content-type": "application/json" } }))).json();
    const { slug } = await asBen("", publication("Dunes")), { passcode } = await asBen(`/${slug}/main-sharing`, json("PUT", { action: "custom", policy: { audience: "passcode", comments: true } }));
    const says = (code: string, of = slug) => fetch(unlocking(server, of), json("POST", { passcode: code })).then(readEntered).catch(error => whyNotEntered(error, false));
    expect({ right: await says(passcode), wrong: await says("WRONG1"), empty: await says(" "), gone: await says(passcode, "nowhere") }).toEqual({ right: "open", wrong: "wrong", empty: "problem", gone: "open" });
    // No guard in front of it answers 403, so without a code it is always the passcode.
    const past = async (headers: Record<string, string>) => {
      const reply = await server.handle(new Request(unlocking(server, slug), { ...json("POST", { passcode: "WRONG1" }), headers: { "content-type": "application/json", ...headers } }));
      return [reply.status, await readEntered(reply)];
    };
    expect([await past({}), await past({ origin: "https://elsewhere.example.org", "sec-fetch-site": "cross-site" }), await past({ [ACCOUNT_HEADER]: ben.id }), await past({ [ACCOUNT_HEADER]: ben.id, cookie: "__Host-reslope_session=ended" })])
      .toEqual([[403, "wrong"], [403, "wrong"], [401, "problem"], [401, "problem"]]);
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
    expect([await says("WRONG1"), await says(passcode)]).toEqual(["wrong", "slow"]);
  });

  it("is taken only from a successful answer to an unlock request, and only under its own name", async () => {
    const { server, fetch, enter, proofs } = await phone(), good = proof("good");
    for (const status of [201, 400, 403, 404]) {
      answer(server, good, status);
      await enter();
    }
    for (const cookie of [proof("a", undefined, "ah_main_site_1"), proof("a", undefined, "__Host-ah_share_1"), proof("a", undefined, "__Host-ah_main_"), proof("a", undefined, "x__Host-ah_main_site_1"),
      proof("a", undefined, "__Host-ah_main_site.1"), "other=__Host-ah_main_site_1=a; Max-Age=60", proof("a", "Max-Age=0"), proof("a", "Expires=Thu, 01 Jan 2099 00:00:00 GMT"), proof("a", "Path=/") + ", other=1; Max-Age=60"]) {
      answer(server, cookie);
      await enter();
    }
    server.fault = request => /artifacts/.test(request.path) ? Response.json({}, { headers: { "set-cookie": good } }) : undefined;
    const under = server.baseUrl + "/api/v1/artifacts/dunes/";
    for (const [address, method] of [[under + "main-sharing/unlock", "GET"], [under + "main-sharing", "POST"], [under + "main-sharing/unlock/more", "POST"], [under + "x/main-sharing/unlock", "POST"], [under + "tags?next=/main-sharing/unlock", "POST"]]) {
      await fetch(address, { method });
    }
    expect(await proofs()).toEqual([]);
    answer(server, `reslope_session=no; Path=/, ${good}, __Host-reslope_session=no; Path=/, other=1; Path=/`);
    await enter();
    expect(await proofs()).toEqual(["site_1=good"]);
    expect(sent.some(({ headers }) => /=no|other/.test(headers.get("cookie") ?? ""))).toBe(false);
  });

  it("is sent only with the session, and not while one is opened", async () => {
    const { server, ada, fetch, read, enter, proofs } = await phone();
    answer(server, proof("mine"));
    // Without the session a browser would not keep it either.
    await enter({ credentials: "omit" });
    expect(await proofs()).toEqual([]);
    await enter();
    await read();
    sent.length = 0;
    await fetch(server.baseUrl + "/api/v1/instance", { credentials: "omit" });
    await endSessions(ada);
    expect(await proofs()).toEqual(["site_1=mine"]);
    expect(sent.map(({ path, headers }) => [path, headers.get("cookie")?.includes("ah_main") ?? false])).toEqual([
      ["/api/v1/instance", false], ["/api/v1/feed", true], ["/api/v1/auth/me", false], ["/api/v1/auth/app-session", false], ["/api/v1/feed", true]]);
    await expect(fetch(server.baseUrl + "/api/v1/feed", { headers: { cookie: "__Host-ah_main_site_1=own" } })).rejects.toThrow("Leave out the cookie header");
  });

  it("stays with its connection, also beside another account of the same server", async () => {
    const { server, app, requests, enter, proofs } = await phone(), other = installServer("https://two.example.org");
    const ben = await app.connect(await server.person("Ben")), far = await app.connect(await other.person("Ada"));
    answer(server, proof("mine"));
    await enter();
    for (const { id, baseUrl } of [ben, far]) expect(await carried(() => requests.fetchFor(id)(baseUrl + "/api/v1/feed"))).toEqual([]);
    expect(await proofs()).toEqual(["site_1=mine"]);
  });

  it("ends when the server says, and after 12 hours at the latest", async () => {
    const { server, enter, proofs } = await phone();
    vi.useFakeTimers({ toFake: ["Date"] });
    const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
    answer(server, proof("short", "Max-Age=60"));
    await enter();
    answer(server, proof("long", "Max-Age=99999999", "__Host-ah_main_site_2"));
    await enter();
    later(59);
    expect(await proofs()).toEqual(["site_1=short", "site_2=long"]);
    later(1);
    expect(await proofs()).toEqual(["site_2=long"]);
    later(12 * 60 * 60 - 61);
    expect(await proofs()).toEqual(["site_2=long"]);
    later(1);
    expect(await proofs()).toEqual([]);
  });

  it("is replaced by the next one for the same artifact, and stays after a wrong passcode", async () => {
    const { server, enter, proofs } = await phone();
    for (const value of ["first", "second"]) {
      answer(server, proof(value));
      await enter();
    }
    answer(server, proof("third"), 403);
    expect((await enter()).status).toBe(403);
    expect(await proofs()).toEqual(["site_1=second"]);
  });

  it("goes at sign-out, also when its answer comes later", async () => {
    const { server, app, ada, id, requests, enter, read, proofs } = await phone(), held = gate();
    answer(server, proof("early"));
    await enter();
    server.fault = async request => {
      if (!request.path.endsWith("/unlock")) return;
      await held.pass();
      return Response.json({ ok: true }, { headers: { "set-cookie": proof("late", undefined, "__Host-ah_main_site_2") } });
    };
    const pending = failure(enter());
    await when(() => held.reached);
    await requests.signOut(id);
    expect(await pending).toEqual(because("signed-out", true));
    expect((await app.connect(ada)).id).toBe(id);
    await read();
    held.open();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(await proofs()).toEqual([]);
  });

  it.each(["person", "server"])("goes when another %s takes the connection over", async what => {
    const { server, app, id, requests, enter, proofs } = await phone(), other = installServer("https://two.example.org");
    const taker = await app.connect(await (what === "person" ? server : other).person("Ben")), tokens = (await app.connections.readTokens(taker.id))!;
    answer(server, proof("mine"));
    await enter();
    expect(await proofs()).toEqual(["site_1=mine"]);
    await app.stores.store.write((await app.stores.store.read())!.replaceAll(server.baseUrl, taker.baseUrl));
    await app.stores.secrets.write(id, { baseUrl: taker.baseUrl, tokens });
    await app.connections.replaceTokens(id, tokens, taker.account);
    expect(await carried(() => requests.fetchFor(id)(taker.baseUrl + "/api/v1/feed"))).toEqual([]);
  });

  it("is in no store, no error and no log", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map(name => vi.spyOn(console, name));
    const { server, app, kept, id, ada, read, enter, proofs } = await phone();
    answer(server, proof("hidden"));
    await enter();
    // Another session is written to the store while the proof is there.
    await endSessions(ada);
    expect(await proofs()).toEqual(["site_1=hidden"]);
    server.fault = on("/api/v1/feed", "undelivered");
    const error = await read().catch(error => error);
    expect(error).toBeInstanceOf(RequestError);
    const text = [String(error.stack), JSON.stringify(error), String(error.cause), JSON.stringify([...kept.values()]), await app.stores.store.read(), JSON.stringify(await app.stores.secrets.read(id)),
      JSON.stringify(logs.map(log => log.mock.calls))].join();
    expect(text).not.toMatch(/ah_main|hidden/);
    logs.forEach(log => log.mockRestore());
  });

  it("is left to the cookie store of an app that has one", async () => {
    const { server, fetch, read } = await one("desktop");
    answer(server, proof("mine"));
    await fetch(unlocking(server), json("POST", { passcode: "K7M2PQ" }));
    await read();
    expect(sent.at(-1)!.headers.get("cookie")).toMatch(/^__Host-reslope_session=[\w-]+$/);
  });
});
