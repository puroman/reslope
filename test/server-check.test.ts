import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkServer, readAddress, shortAddress, type Answer } from "@reslope/connections/check";

const instance = { displayName: "Team", signInEnabled: true, apiVersions: ["1"] };
const says = (body: unknown, status = 200) => async (): Promise<Answer> => ({ status, body: typeof body === "string" ? body : JSON.stringify(body) });
const never = async () => { throw new Error("Nothing may be sent to this address"); };

/** What a person types, then the address it stands for or the problem. After "insecure" comes the address that a yes allows. */
const addresses: [typed: string, read: string][] = [
  // A bare name
  ["team.example.test", "https://team.example.test"],
  ["  team.example.test/  ", "https://team.example.test"],
  ["team.example.test:8443", "https://team.example.test:8443"],
  ["team.example.test:80", "https://team.example.test:80"],
  ["team.example.test?q=1", "https://team.example.test"],
  ["10.0.4.12:3000", "https://10.0.4.12:3000"],
  // A server under a path, with what a browser adds after it
  ["team.example.test/reslope", "https://team.example.test/reslope"],
  ["team.example.test:8443/tools/reslope/", "https://team.example.test:8443/tools/reslope"],
  ["HTTPS://Team.Example.test/reslope/?q=1#top", "https://team.example.test/reslope"],
  ["https://team.example.test/a%2fb", "invalid"],
  // This computer
  ["localhost", "http://localhost"],
  ["LOCALHOST:4310", "http://localhost:4310"],
  ["localhost?q=1", "http://localhost"],
  ["127.0.0.1:4310/reslope", "http://127.0.0.1:4310/reslope"],
  ["127.2.3.4", "http://127.2.3.4"],
  ["127.1:4310", "http://127.0.0.1:4310"],
  ["[::1]:4310", "http://[::1]:4310"],
  ["https://localhost:4310", "https://localhost:4310"],
  // A name on this computer needs a yes
  ["r7k2.localhost:4777", "insecure http://r7k2.localhost:4777"],
  ["R7K2.localhost:4777/reslope/?q=1", "insecure http://r7k2.localhost:4777/reslope"],
  ["a.b.localhost", "insecure http://a.b.localhost"],
  ["http://r7k2.localhost:4777/", "insecure http://r7k2.localhost:4777"],
  ["https://r7k2.localhost", "https://r7k2.localhost"],
  // Names that only look like this computer
  ["localhost.example.test", "https://localhost.example.test"],
  ["x.localhost.example.test", "https://x.localhost.example.test"],
  ["127.0.0.1.example.test", "https://127.0.0.1.example.test"],
  ["evil-localhost", "https://evil-localhost"],
  ["http://localhost.example.test", "insecure http://localhost.example.test"],
  ["http://x.localhost.example.test", "insecure http://x.localhost.example.test"],
  ["http://127.0.0.1.example.test", "insecure http://127.0.0.1.example.test"],
  ["http://evil-localhost", "insecure http://evil-localhost"],
  // Without encryption, the local network included
  ["http://team.example.test/reslope", "insecure http://team.example.test/reslope"],
  ["http://10.0.4.12:3000", "insecure http://10.0.4.12:3000"],
  ["http://192.168.1.20", "insecure http://192.168.1.20"],
  ["http://printer.local", "insecure http://printer.local"],
  ["http://0.0.0.0:4310", "insecure http://0.0.0.0:4310"],
  // Other schemes, also when they are written badly
  ["ftp://team.example.test", "invalid"],
  ["ftp:/team.example.test", "invalid"],
  ["ftp:team.example.test", "invalid"],
  ["ftp://localhost", "invalid"],
  ["ws://team.example.test", "invalid"],
  ["file:///etc/hosts", "invalid"],
  ["javascript:alert(1)", "invalid"],
  ["mailto:ada@example.test", "invalid"],
  ["dev.reslope.app:/signed-in", "invalid"],
  ["https:team.example.test", "invalid"],
  ["http:/team.example.test", "invalid"],
  ["https//team.example.test", "invalid"],
  ["htps//team.example.test/reslope", "invalid"],
  ["ht!tp://team.example.test", "invalid"],
  ["team.example.test//reslope", "https://team.example.test//reslope"],
  // A user and a password
  ["https://user:secret@team.example.test", "invalid"],
  ["user:secret@team.example.test", "invalid"],
  ["user:123@team.example.test", "invalid"],
  ["user@team.example.test", "invalid"],
  ["team.example.test@other.example.test", "invalid"],
  // Look-alike characters show as what they are
  ["t\u0435am.example.test", "https://xn--tam-rdd.example.test"],
  ["localho\u0455t", "https://xn--localhot-qhh"],
  ["http://localho\u0455t", "insecure http://xn--localhot-qhh"],
  ["x.localho\u0455t", "https://x.xn--localhot-qhh"],
  ["\uff4cocalhost:4310", "http://localhost:4310"],
  ["team\uff0eexample.test", "https://team.example.test"],
  ["team.example.test\uff0fother", "invalid"],
  // Not an address
  ["", "invalid"],
  ["   ", "invalid"],
  ["not an address", "invalid"],
  ["team\\example.test", "invalid"],
  ["team\n.example.test", "invalid"],
];

afterEach(() => vi.unstubAllGlobals());

// React Native has no complete URL, so Expo brings its own. Both have to read an address the same way.
const mobile = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
const phoneUrl = createRequire(mobile.resolve("expo/package.json"))("whatwg-url-minimum").URL;

describe.each([["the desktop", URL], ["the phone", phoneUrl]])("On %s", (_, implementation) => {
  it.each(addresses)("reads %j as %s", async (typed, expected) => {
    vi.stubGlobal("URL", implementation);
    const [address, insecure] = expected.split(" ").reverse();
    const problem = expected === "invalid" ? { problem: "invalid", address: typed.trim() } : insecure && { problem: "insecure", address };
    for (const agreed of [false, true]) {
      const server = { baseUrl: address, allowInsecureHttp: !!insecure };
      const refused = expected === "invalid" || !agreed ? problem : undefined;
      expect(readAddress(typed, agreed)).toEqual(refused || server);
      const read = vi.fn(says(instance));
      expect(await checkServer(typed, agreed, read)).toEqual(refused || { found: { ...server, name: "Team" } });
      expect(read.mock.calls).toEqual(refused ? [] : [[address + "/api/v1/instance"]]);
    }
  });
});

it("reads a long query at once", () => {
  const start = performance.now();
  const read = readAddress("team.example.test?" + "?".repeat(200_000) + "\u2028end", false);
  expect(performance.now() - start).toBeLessThan(1000);
  expect(read).toEqual({ baseUrl: "https://team.example.test", allowInsecureHttp: false });
});

it("shows an address without its scheme, unless it is not encrypted", () => {
  expect(shortAddress({ baseUrl: "https://team.example.test/reslope", allowInsecureHttp: false })).toBe("team.example.test/reslope");
  expect(shortAddress({ baseUrl: "http://10.0.4.12:3000", allowInsecureHttp: true })).toBe("http://10.0.4.12:3000");
});

it("asks the server at the address, under its path", async () => {
  const read = vi.fn(says(instance));
  expect(await checkServer("Team.example.test/reslope/?q=1", false, read)).toEqual({ found: { baseUrl: "https://team.example.test/reslope", allowInsecureHttp: false, name: "Team" } });
  expect(read.mock.calls).toEqual([["https://team.example.test/reslope/api/v1/instance"]]);
});

it("sends nothing to an address that cannot be used", async () => {
  const read = vi.fn(never);
  expect(await checkServer("ftp://team.example.test", true, read)).toEqual({ problem: "invalid", address: "ftp://team.example.test" });
  expect(await checkServer("http://10.0.4.12:3000", false, read)).toEqual({ problem: "insecure", address: "http://10.0.4.12:3000" });
  expect(read).not.toHaveBeenCalled();
  expect(await checkServer("http://10.0.4.12:3000", true, says(instance)))
    .toEqual({ found: { baseUrl: "http://10.0.4.12:3000", allowInsecureHttp: true, name: "Team" } });
});

const old = { displayName: "Team", signInEnabled: true };
it.each([
  ["no answer", never, { problem: "unreachable" }],
  ["a proxy without its server", says("Bad gateway", 502), { problem: "unreachable", status: 502 }],
  ["a busy server that says how long", async () => ({ status: 429, body: "{}", retryAfter: 90 }), { problem: "busy", retryAfter: 90 }],
  ["a busy server that does not say it", says("Too many requests", 429), { problem: "busy", retryAfter: 60 }],
  ["a redirect", says("", 302), { problem: "moved" }],
  ["a web page", says("<!doctype html>"), { problem: "other" }],
  ["an empty or cut answer", says(""), { problem: "other" }],
  ["a missing page", says(instance, 404), { problem: "other" }],
  ["other JSON", says({ displayName: "Team" }), { problem: "other" }],
  ["null", says("null"), { problem: "other" }],
  ["0.2, which has no list of versions", says(old), { problem: "old" }],
  ["an old server that says its release", says({ ...old, release: "0.2.9" }), { problem: "old", release: "0.2.9" }],
  ["a release that is not one", says({ ...old, release: "0.2.9 <b>" }), { problem: "old" }],
  ["a release that is not text", says({ ...old, release: ["0.2.9"] }), { problem: "old" }],
  ["a later version of the API", says({ ...instance, apiVersions: ["2"], release: "9.0.0" }), { problem: "new" }],
])("explains %s", async (_, read, expected) => {
  expect(await checkServer("team.example.test", false, read)).toEqual({ address: "team.example.test", ...expected });
});

it.each([
  ["has every feature the app needs", { features: ["app-session", "later-name", "preview-address"], release: "0.3.3" }, undefined],
  ["lacks one of them", { features: ["app-session"], release: "0.3.3" }, { problem: "old", release: "0.3.3" }],
  ["lists none, as up to 0.3.2", {}, { problem: "old" }],
  ["sends something else as the list", { features: "app-session preview-address" }, { problem: "old" }],
  ["speaks only a later version", { apiVersions: ["2"], features: [] }, { problem: "new" }],
])("says whether a server is enough for the app when it %s", async (_, said, expected) => {
  const read = says({ ...instance, ...said }), found = { found: { baseUrl: "https://team.example.test", allowInsecureHttp: false, name: "Team" } };
  expect(await checkServer("team.example.test", false, read, ["app-session", "preview-address"]))
    .toEqual(expected ? { address: "team.example.test", ...expected } : found);
  if (!("apiVersions" in said)) expect(await checkServer("team.example.test", false, read)).toEqual(found);
});

it("cleans the name that a server chose", async () => {
  const nameOf = async (displayName: string) => {
    const checked = await checkServer("team.example.test", false, says({ ...instance, displayName }));
    return "found" in checked && checked.found.name;
  };
  expect(await nameOf(" Team\u202e\n\u200b  A ")).toBe("Team A");
  for (const blank of ["", "\u0000 ", "\u3164", "\u2800 \u2800", "\u115f\u1160\uffa0"]) expect(await nameOf(blank)).toBe("team.example.test");
  expect(await nameOf("x".repeat(500))).toBe("x".repeat(60));
  // Accents that are stacked would cover the lines around the name. The marks that a language needs, and emoji, stay as they are.
  expect(await nameOf("T" + "\u0301".repeat(40) + "eam")).toBe("T" + "\u0301".repeat(5) + "eam");
  expect(await nameOf("T" + "\u0301\u200d".repeat(40) + "eam")).toBe("T" + "\u200d\u0301".repeat(5).slice(1) + "\u200deam");
  // The two Burmese words have four and more marks on a letter, some beside it. The Hebrew and the Tibetan letter have five each.
  for (const name of ["လျှို့ဝှက်", "မြှုံ့", "\u05e9\u05bc\u05c1\u05b8\u05bd\u0591", "\u0f56\u0fb7\u0fb2\u0f71\u0f74\u0f83", "Vie\u0302\u0323t", "\u05e9\u05bc\u05c1\u05b8\u0591", "\u0f66\u0f92\u0fb2\u0f74\u0f56", "\u2764\ufe0f\u200d\ud83d\udd25"]) expect(await nameOf(name)).toBe(name);
  // A long run of joiners is no work.
  const start = performance.now();
  expect(await nameOf("a" + "\u200d".repeat(9999))).toBe("a" + "\u200d".repeat(59));
  expect(performance.now() - start).toBeLessThan(50);
});
