import { createArtifactClient } from "@reslope/client";
import { createRequests, RequestError, type SessionCookie } from "@reslope/connections/requests";
import { describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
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

async function one(kind: Kind, baseUrl = "https://one.example.org") {
  const server = installServer(baseUrl), installed = install(kind);
  const ada = await server.person("Ada"), { id } = await installed.app.connect(ada);
  const fetch = installed.requests.fetchFor(id), read = () => fetch(baseUrl + "/api/v1/feed");
  return { server, ada, id, fetch, read, ...installed };
}

const count = (path: string, method?: string) => sent.filter(item => item.path === path && (!method || item.method === method)).length;
const openings = () => count("/api/v1/auth/app-session", "POST");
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

describe.each(kinds)("%s", kind => {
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

  it("opens exactly one session for 20 requests at once on an ended one", async () => {
    const { ada, read } = await one(kind);
    expect((await read()).status).toBe(200);
    await endSessions(ada);
    const answers = await Promise.all(Array.from({ length: 20 }, read));
    expect(answers.map(answer => answer.status)).toEqual(Array(20).fill(200));
    expect(openings()).toBe(2);
    // The browser's own cookie store adds the ended one. The module sends the token alone.
    if (kind === "phone") expect(sent.filter(request => request.path === "/api/v1/auth/app-session").map(({ headers }) => headers.get("cookie"))).toEqual([null, null]);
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

  it("asks for a good session where the server would answer an anonymous visitor", async () => {
    const { server, ada, fetch } = await one(kind);
    const { slug } = await (await fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"))).json();
    await endSessions(ada);
    expect((await (await fetch(server.baseUrl + "/api/v1/auth/me?controls=feed")).json()).user.id).toBe(ada.id);
    await endSessions(ada);
    expect((await (await fetch(`${server.baseUrl}/api/v1/artifacts/${slug}/editor`)).json()).mode).toBe("source");
  });

  it("repeats only once", async () => {
    const { server, ada, read } = await one(kind);
    await read();
    await endSessions(ada);
    server.fault = on("/api/v1/feed", Response.json({}, { status: 401 }));
    expect((await read()).status).toBe(401);
    expect([count("/api/v1/feed"), openings()]).toEqual([3, 2]);
  });

  it("publishes once and for the right person after the session has ended", async () => {
    const { server, ada, fetch } = await one(kind);
    // Without a session this server would take the artifact from an anonymous visitor.
    await fetch(server.baseUrl + "/api/v1/artifacts", publication("First"));
    await endSessions(ada);
    expect((await fetch(server.baseUrl + "/api/v1/artifacts", publication("Second"))).status).toBe(200);
    expect([await owners(server, "First"), await owners(server, "Second")]).toEqual([[ada.id], [ada.id]]);
    expect(count("/api/v1/artifacts", "POST")).toBe(2);
  });

  it("never repeats a write, whatever the server says", async () => {
    const { server, ada, fetch } = await one(kind);
    for (const status of [401, 403, 404]) {
      server.fault = async request => {
        if (request.path !== "/api/v1/artifacts") return;
        await rbacQuery("UPDATE sessions SET revoked_at=1 WHERE user_id=$1 AND grant_id IS NOT NULL", [ada.id]);
        return Response.json({}, { status });
      };
      sent.length = 0;
      expect((await fetch(server.baseUrl + "/api/v1/artifacts", publication("Dunes"))).status).toBe(status);
      expect(count("/api/v1/artifacts")).toBe(1);
    }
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

  it("sends a stream once", async () => {
    const { server, ada, fetch } = await one(kind);
    await fetch(server.baseUrl + "/api/v1/feed");
    await endSessions(ada);
    const { body, ...init } = publication("Stream");
    const answer = await fetch(server.baseUrl + "/api/v1/artifacts", { ...init, body: new Blob([body as string]).stream(), duplex: "half" } as RequestInit);
    expect([answer.status, await owners(server, "Stream")]).toEqual([200, [ada.id]]);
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
    for (const name of ["Cookie", "Authorization", "Origin"]) {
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
    for (const { fetchFor } of [requests, restart()]) expect(await failure(fetchFor(id)(other.baseUrl + "/api/v1/feed"))).toEqual(because("signed-out"));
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
      ?? on("/api/v1/instance", Response.json({ release: "0.3.0" }))(request);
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
    expect(error.failure).toEqual({ ok: false, reason: "signed-out" });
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

  it("stores nothing when sign-out comes while a session opens", async () => {
    const { server, id, read, requests, kept } = await one(kind);
    let release = () => {};
    server.fault = request => request.path === "/api/v1/auth/app-session" ? new Promise<void>(resolve => { release = resolve; }) : undefined;
    const running = failure(read());
    await when(() => openings() === 1);
    const leaving = requests.signOut(id);
    expect(await running).toEqual(because("signed-out"));
    release();
    expect(await leaving).toMatchObject({ ok: true });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(kept.size).toBe(0);
    expect(count("/api/v1/feed")).toBe(0);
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

it.each(["read", "write", "remove"] as const)("says when the secret store cannot %s", async broken => {
  const { id, read, requests, network } = await one("phone");
  network.cookies![broken] = async () => { throw new Error("Locked"); };
  if (broken === "remove") expect(await requests.signOut(id)).toEqual({ ok: false, reason: "storage" });
  else expect(await failure(read())).toEqual(because("storage"));
});
