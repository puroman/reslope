import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { checkServer, connections } from "../src/connections.ts";
import { setAllowsHttp } from "../src/settings.ts";

const features = ["app-session", "app-sign-in-phone", "comments-overview", "preview-address"];
const instance = { displayName: "Team", signInEnabled: true, apiVersions: ["1"], release: "0.3.3", features };
const without = (...names: string[]) => ({ ...instance, features: features.filter(name => !names.includes(name)) });

const real = phone.fetch;
let asked: string[];
let answer: () => Response;
const says = (body: object | string, status = 200) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
beforeEach(() => {
  asked = [];
  phone.fetch = async address => { asked.push(address); return answer(); };
});
afterEach(() => {
  phone.fetch = real;
  setAllowsHttp(false);
});

it("finds a server that the app can use with one question, and keeps nothing", async () => {
  answer = says(instance);
  assert.deepEqual(await checkServer(" team.example.test/reslope/ "), { found: { baseUrl: "https://team.example.test/reslope", allowInsecureHttp: false, name: "Team" } });
  assert.deepEqual(asked, ["https://team.example.test/reslope/api/v1/instance"]);
  assert.deepEqual(await connections.list(), []);
});

it("names why the app cannot use a server", async () => {
  const problem = async (typed = "team.example.test") => {
    const checked = await checkServer(typed);
    assert.ok("problem" in checked);
    assert.equal(checked.address, "team.example.test");
    return checked.problem;
  };
  for (const [says_, expected] of [
    [() => { throw new Error("No route"); }, "unreachable"],
    [says("", 502), "unreachable"],
    [says("", 429), "busy"],
    [says("", 301), "moved"],
    [says("<h1>Hello</h1>"), "other"],
    [says({ name: "Something else" }), "other"],
    [says(instance, 404), "other"],
    [says("x".repeat(70_000)), "other"],
    [says({ displayName: "Team", signInEnabled: true }), "old"],
    // Up to 0.3.2 a server lists no features.
    [says({ ...instance, release: undefined, features: undefined }), "old"],
    // It can show an artifact, but would never return to the app after a sign-in.
    [says(without("app-sign-in-phone")), "old"],
    [says(without("preview-address")), "old"],
    [says(without("app-session")), "old"],
    [says({ ...instance, apiVersions: ["2"] }), "new"],
    [says({ ...instance, signInEnabled: false }), "off"],
  ] as [() => Response, string][]) {
    answer = says_;
    assert.equal(await problem(), expected);
  }
  assert.equal(asked.length, 15);
});

it("sends nothing to an address that cannot be used", async () => {
  assert.deepEqual(await checkServer("ftp://team.example.test"), { problem: "invalid", address: "ftp://team.example.test" });
  assert.deepEqual(await checkServer("http://10.0.4.12:3000"), { problem: "insecure", address: "http://10.0.4.12:3000" });
  assert.deepEqual(asked, []);
});

it("asks a server without encryption once the person allows it", async () => {
  answer = says(instance);
  setAllowsHttp(true);
  assert.deepEqual(await checkServer("http://10.0.4.12:3000"), { found: { baseUrl: "http://10.0.4.12:3000", allowInsecureHttp: true, name: "Team" } });
  assert.deepEqual(asked, ["http://10.0.4.12:3000/api/v1/instance"]);
  setAllowsHttp(false);
  assert.deepEqual(await checkServer("http://10.0.4.12:3000"), { problem: "insecure", address: "http://10.0.4.12:3000" });
  assert.equal(asked.length, 1);
});
