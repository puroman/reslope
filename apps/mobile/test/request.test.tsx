import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, it } from "node:test";
import { connections } from "../src/connections.ts";
import { ask, sender } from "../src/request.ts";
import { setAllowsHttp } from "../src/settings.ts";

const real = phone.fetch;
afterEach(() => {
  phone.fetch = real;
  setAllowsHttp(false);
  phone.files.clear();
});

describe("what is sent", () => {
  let sent: [string, RequestInit][];
  beforeEach(() => {
    sent = [];
    phone.fetch = async (address, init) => { sent.push([address, init]); return new Response("{}"); };
  });
  const addresses = () => sent.map(([address]) => address);

  it("goes without cookies and follows no redirect, whatever the caller asks for", async () => {
    const send = sender("https://team.example.test");
    for (const redirect of [undefined, "follow", "manual"] as const) await send("https://team.example.test/api", { redirect, credentials: "include", method: "POST" });
    for (const [, init] of sent) assert.deepEqual([init.credentials, init.redirect, init.method], ["omit", "manual", "POST"]);
    await send("https://team.example.test/api", { redirect: "error" });
    assert.equal(sent.at(-1)![1].redirect, "error");
  });

  it("goes to nothing outside the server", async () => {
    const send = sender("https://team.example.test/reslope");
    for (const address of ["https://team.example.test/reslope", "https://team.example.test/reslope/api?q=1", new URL("https://team.example.test/reslope/")]) await send(address);
    assert.equal(sent.length, 3);
    for (const address of ["https://other.example.test/reslope", "http://team.example.test/reslope", "https://team.example.test:8443/reslope", "https://team.example.test/",
      "https://team.example.test/reslope2", "https://team.example.test/reslope/../admin", "https://team.example.test/reslope/%2e%2e/admin", "https://team.example.test.evil.test/reslope", "file:///etc/hosts"]) {
      await assert.rejects(send(address), /not on this server/, address);
    }
    assert.equal(sent.length, 3);
  });

  it("uses http only while the person allows it, also for a server that is already in the list", async () => {
    setAllowsHttp(true);
    const { id } = await connections.add({ baseUrl: "http://10.0.4.12:3000", allowInsecureHttp: true });
    const { baseUrl } = (await connections.get(id))!;
    const send = sender(baseUrl);
    await send(`${baseUrl}/api`);
    setAllowsHttp(false);
    await assert.rejects(send(`${baseUrl}/api`), /insecure/);
    await assert.rejects(ask(baseUrl, `${baseUrl}/api`), /insecure/);
    assert.deepEqual(addresses(), ["http://10.0.4.12:3000/api"]);
    setAllowsHttp(true);
    await send(`${baseUrl}/api`);
    assert.equal(sent.length, 2);
  });

  it("needs no yes for http to the phone itself", async () => {
    for (const server of ["http://localhost:4310", "http://127.0.0.1:4310", "http://[::1]:4310"]) await sender(server)(server);
    assert.equal(sent.length, 3);
  });

  it("is sent from this one file", async () => {
    const folder = fileURLToPath(new URL("../src/", import.meta.url));
    const senders = [];
    for (const name of await readdir(folder, { recursive: true })) {
      if (/\.tsx?$/.test(name) && /\bfetch\(|expo\/fetch|XMLHttpRequest|WebSocket|EventSource|downloadFileAsync|createUploadTask/.test(await readFile(folder + name, "utf8"))) senders.push(name);
    }
    assert.deepEqual(senders, ["request.ts"]);
  });
});

describe("an answer", () => {
  let server: Server, base: string, answer: RequestListener, asked: string[];
  beforeEach(async () => {
    asked = [];
    server = createServer((request, response) => { asked.push(request.url!); answer(request, response); });
    await new Promise<void>(listening => server.listen(0, "127.0.0.1", listening));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { server.closeAllConnections(); server.close(); });

  it("comes with its status and text", async () => {
    answer = (_, response) => { response.end("Zoë"); };
    assert.deepEqual(await ask(base, `${base}/api`), { status: 200, body: "Zoë" });
  });

  it("is a new one each time, not one that the phone or a proxy has kept, and none of them keeps it", async () => {
    let cache: string | undefined;
    answer = (request, response) => { cache = request.headers["cache-control"]; response.end(); };
    await ask(base, `${base}/api`);
    assert.equal(cache, "no-cache, no-store");
  });

  it("is the redirect itself, and nobody asks where it leads", async () => {
    answer = (_, response) => { response.writeHead(302, { location: "/elsewhere" }).end("moved"); };
    assert.deepEqual(await ask(base, `${base}/api`), { status: 302, body: "" });
    assert.deepEqual(asked, ["/api"]);
  });

  it("has no text if it is too long", async () => {
    answer = (_, response) => { response.write("a".repeat(600)); setTimeout(() => response.end("b".repeat(600)), 20); };
    assert.deepEqual(await ask(base, `${base}/api`, { size: 1000 }), { status: 200, body: "" });
    assert.equal((await ask(base, `${base}/api`, { size: 1200 })).body.length, 1200);
  });

  it("has to be complete in time", async () => {
    answer = () => {};
    await assert.rejects(ask(base, `${base}/api`, { time: 50 }));
    answer = (_, response) => { response.write("the start"); };
    await assert.rejects(ask(base, `${base}/api`, { time: 50 }));
  });
});
