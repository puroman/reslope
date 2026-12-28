import assert from "node:assert/strict";
import { it } from "node:test";
import { createConnections, memoryStores } from "@reslope/connections";
import { accountsFor, linkIn, readLink, wordsAgain } from "../src/browser-link.ts";

const link = (page: string, more: Record<string, string> = {}) => "dev.reslope.desktop:/open?" + new URLSearchParams({ url: page, ...more });

it("reads an artifact, its version and its discussion, and drops all else", () => {
  assert.deepEqual(readLink(link("https://pages.example.test/s/plan?version=ver_1&thread=th-2&comments=all&share=secret&token=x#more=9", { account: "maya", more: "x" })),
    { server: "https://pages.example.test", address: "https://pages.example.test/s/plan?version=ver_1&comments=all&thread=th-2", account: "maya" });
  assert.deepEqual(readLink(link("http://192.168.0.7:4310/tools/reslope/s/plan/")), { server: "http://192.168.0.7:4310/tools/reslope", address: "http://192.168.0.7:4310/tools/reslope/s/plan", account: undefined });
  // The address of a discussion names it after the "#", and that counts before the other way.
  assert.equal(readLink(link("https://pages.example.test/s/plan?thread=th-1#comment=th-2"))!.address, "https://pages.example.test/s/plan?thread=th-2");
  assert.equal(readLink(link("https://pages.example.test/s/plan#comment=" + encodeURIComponent('"><script>')))!.address, "https://pages.example.test/s/plan");
  assert.equal(readLink(link("https://pages.example.test/s/plan?version=" + encodeURIComponent('"><script>')))!.address, "https://pages.example.test/s/plan");
});

it("refuses what is not an artifact of a server", () => {
  const page = "https://pages.example.test/s/plan";
  for (const text of ["", "x", "dev.reslope.desktop:", "dev.reslope.desktop:/open", "reslope:/open?url=" + page, "https:/open?url=" + page, "dev.reslope.desktop:/remove?url=" + page, "dev.reslope.desktop://open?url=" + page,
    "dev.reslope.desktop://host/open?url=" + page, link(page) + "&x=" + "x".repeat(2000)]) assert.equal(readLink(text), null, text);
  for (const address of ["", "/s/plan", "file:///s/plan", "javascript:alert(1)//s/plan", "data:text/html,/s/plan", "reslope-ui://files/s/plan", "https://maya:secret@pages.example.test/s/plan", "https://pages.example.test@evil.example.test:x/s/plan",
    "https://pages.example.test/", "https://pages.example.test/v/secret", "https://pages.example.test/c/list", "https://pages.example.test/s/", "https://pages.example.test/s/plan/edit", "https://pages.example.test/s/..", "https://pages.example.test/s/%2e%2e", "https://pages.example.test/s/a%2Fb",
    "https://pages.example.test/api/v1/s/plan/../../auth/logout", "http://localhost:4310/s/plan", "http://LOCALHOST./s/plan", "http://main.reslope.localhost:4310/s/plan"]) assert.equal(readLink(link(address)), null, address);
  // A user name in front of another server is not that server.
  assert.equal(readLink(link("https://pages.example.test.evil.example.test/s/plan"))!.server, "https://pages.example.test.evil.example.test");
});

it("finds the accounts of exactly this server, and the one that the page names", async () => {
  const { store, secrets } = memoryStores(), list = createConnections({ store, secrets });
  const one = await list.add({ baseUrl: "https://pages.example.test/team", account: { subject: "maya" } }), two = await list.add({ baseUrl: "https://pages.example.test/team", account: { subject: "leo" } });
  for (const baseUrl of ["https://pages.example.test", "https://pages.example.test:8443/team", "http://pages.example.test/team"]) await list.add({ baseUrl, allowInsecureHttp: true });
  const found = async (page: string, account?: string) => accountsFor(readLink(link(page, account ? { account } : {}))!, await list.list()).map(({ id }) => id);
  assert.deepEqual((await found("https://PAGES.example.test:443/team/s/plan")).sort(), [one.id, two.id].sort());
  assert.deepEqual(await found("https://pages.example.test/team/s/plan", "leo"), [two.id]);
  // An unknown name chooses nobody.
  assert.equal((await found("https://pages.example.test/team/s/plan", "eve")).length, 2);
  assert.deepEqual(await found("https://pages.example.test/teams/s/plan"), []);
  assert.deepEqual(await found("https://other.example.test/team/s/plan", "maya"), []);
});

it("finds the link among the words that the app starts with", () => {
  assert.equal(linkIn(["reslope", "--flag", link("https://pages.example.test/s/plan"), "more"]), link("https://pages.example.test/s/plan"));
  assert.equal(linkIn(["reslope", "https://pages.example.test/s/plan", "--x=dev.reslope.desktop:/open"]), undefined);
});

it("starts a new app without the link of this start, and with the one that came at the end", () => {
  const old = "dev.reslope.desktop:/open?url=old", next = "dev.reslope.desktop:/open?url=next";
  assert.deepEqual(wordsAgain(["--no-sandbox", old]), ["--no-sandbox"]);
  assert.deepEqual(wordsAgain(["--no-sandbox", old], next), ["--no-sandbox", next]);
});
