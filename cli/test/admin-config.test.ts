import { expect } from "vitest";
import type { AdminSetting } from "../src/client.js";
import { administrator, controls, nasty, writes } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

/** Runs `reslope admin config …` as the operator. */
const config = (server: FakeServer, options?: Parameters<typeof administrator>[1]) => {
  const admin = administrator(server, options);
  return (...args: string[]) => admin("config", ...args);
};
const setting = (server: FakeServer, key: string) => server.state.settings.find(row => row.key === key)!;
/** What another administrator does. */
function put(server: FakeServer, key: string, change: Partial<AdminSetting>) {
  server.state.settings = server.state.settings.map(row => row.key === key ? { ...row, source: "console", updatedAt: 5, ...change } : row);
}
const effects = async (server: FakeServer, ...values: string[]) => (await config(server)("set", ...values, "--dry-run", "--json")).value.effects.join("\n");

it("get shows value, origin, variable, allowed values and time, for the settings the server names", async ({ server }) => {
  put(server, "createPolicy", { value: "login", updatedAt: 86_400_000 });
  put(server, "signInEmails", { value: "", source: "environment", updatedAt: 86_400_000 });
  const { value } = await config(server)("get", "--json");
  expect(value.settings.map((row: { key: string }) => row.key)).toEqual(server.state.settings.map(row => row.key));
  expect((await config(server)("get", "signInDomains", "createPolicy", "createPolicy", "--json")).value).toEqual({ settings: [
    { key: "signInDomains", kind: "list", value: ["env.example"], source: "environment", variable: "RESLOPE_SIGN_IN_DOMAINS", environmentValue: ["env.example"], allowed: null, updatedAt: null },
    { key: "createPolicy", kind: "enum", value: "login", source: "saved", variable: "RESLOPE_CREATE_POLICY", environmentValue: "open", allowed: ["open", "login", "token"], updatedAt: 86_400_000 },
  ] });
  expect((await config(server)("get", "createPolicy", "auditRetentionDays", "oauthClientHosts", "signInEmails")).out.split("\n")).toEqual([
    "createPolicy\tlogin\tsaved on the server\tRESLOPE_CREATE_POLICY or its default: open\tallowed: open, login, token\tchanged 1970-01-02T00:00:00.000Z",
    "auditRetentionDays\t0\tfrom RESLOPE_AUDIT_RETENTION_DAYS or its default\ta whole number",
    "oauthClientHosts\t(empty)\tfrom RESLOPE_OAUTH_CLIENT_HOSTS or its default\ta list",
    "signInEmails\t(empty)\tfrom RESLOPE_SIGN_IN_EMAILS or its default\ta list\ta value saved 1970-01-02T00:00:00.000Z is not valid and does not count",
  ]);
  // A setting that this version does not know works like the others.
  server.state.settings.push({ key: "novel", env: "RESLOPE_NOVEL", kind: "enum", options: ["a", nasty], value: nasty, envValue: "a", source: "environment", updatedAt: null });
  expect((await config(server)("get", "novel")).out).not.toMatch(controls);
  expect(await config(server)("set", "novel=a", "--yes", "--json")).toMatchObject({ code: 0, value: { changed: true, settings: [{ key: "novel", value: "a", source: "saved" }] } });
});

it("an unknown key exits 2 and names the known ones", async ({ server }) => {
  for (const args of [["get", "nope", "toString"], ["set", "nope=1", "toString=1", "oauthDcr=off", "--yes"], ["unset", "nope", "toString", "--yes"]])
    expect(await config(server)(...args, "--json"), args[0]).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringMatching(/no setting nope, toString\. It has: createPolicy, .*signInEmails/) } });
  expect(writes(server)).toEqual([]);
});

it("set saves all values in one request, and says it only once", async ({ server }) => {
  const args = ["createPolicy=token", " auditRetentionDays = 0400 ", "signInDomains=New.example env.example,new.example", "--yes", "--json"];
  const before = structuredClone(server.state.settings);
  const { code, value, err } = await config(server)("set", ...args);
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(value).toMatchObject({ changed: true, changedKeys: ["createPolicy", "auditRetentionDays", "signInDomains"],
    before: [{ value: "open", source: "environment" }, { value: 0 }, { value: ["env.example"] }],
    settings: [{ key: "createPolicy", value: "token", source: "saved", updatedAt: expect.any(Number) }, { key: "auditRetentionDays", value: 400 }, { value: ["new.example", "env.example"] }] });
  expect(value).not.toHaveProperty("dryRun");
  expect(value.effects.join("\n")).toMatch(/^createPolicy: open → token\n[^]*auditRetentionDays: 0 → 400\n[^]*signInDomains: added new\.example\n/);
  expect(writes(server)).toEqual(["PUT settings"]);
  for (const key of ["oauthDcr", "signInPolicy"]) expect(setting(server, key)).toEqual(before.find(row => row.key === key));

  // The order of a list has no meaning.
  const again = await config(server)("set", "createPolicy=token", "signInDomains=env.example,new.example", "--yes", "--json");
  expect(again).toMatchObject({ code: 0, value: { changed: false, settings: [{ value: "token" }, {}] } });
  expect(again.value).not.toHaveProperty("effects");
  expect((await config(server)("set", ...args.slice(0, 1), "--yes")).out).toBe("Nothing changed: createPolicy = token (saved on the server)");
  expect(writes(server)).toHaveLength(1);
});

it("saves all or nothing, and passes on what the server refuses", async ({ server }) => {
  const before = server.state.settings;
  expect(await config(server)("set", "createPolicy=token", "auditRetentionDays=99999", "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("between 0 and 3650") } });
  expect(server.state.settings).toBe(before);
  const preview = await config(server)("set", "auditRetentionDays=99999", "--dry-run", "--json");
  expect(preview.value.notChecked).toMatch(/too high or too low/);
  expect((await config(server)("set", "createPolicy=token", "--dry-run", "--json")).value).not.toHaveProperty("notChecked");
});

it("set stops before it sends anything when a value cannot be right", async ({ server }) => {
  for (const [args, message] of [
    [["createPolicy="], /no value.*config unset createPolicy.*createPolicy=,/], [["createPolicy= "], /config unset createPolicy/], [["createPolicy"], /not KEY=VALUE/], [["=open"], /not KEY=VALUE/],
    [["createPolicy=open", "createPolicy=token"], /createPolicy is there twice/], [["createPolicy=closed"], /must be one of: open, login, token/],
    [["auditRetentionDays=-1"], /whole number/], [["auditRetentionDays=1.5"], /whole number/], [[], /missing required argument/],
  ] as [string[], RegExp][]) expect(await config(server)("set", ...args, "--yes", "--json"), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringMatching(message) } });
  expect((await config(server)("unset", "oauthDcr", "oauthDcr", "--yes")).code).toBe(2);
  expect(writes(server)).toEqual([]);
});

it("a comma saves an empty list, which is not the same as the environment", async ({ server }) => {
  const { value } = await config(server)("set", "signInDomains=,", "--yes", "--json");
  expect(value).toMatchObject({ changed: true, settings: [{ value: [], source: "saved", environmentValue: ["env.example"] }] });
  expect(value.effects[0]).toBe("signInDomains: removed env.example; the list is empty now");
  expect(await config(server)("set", "signInDomains=,", "--yes", "--json")).toMatchObject({ value: { changed: false } });
});

it("unset returns settings to the environment", async ({ server }) => {
  put(server, "signInDomains", { value: "saved.example" });
  put(server, "createPolicy", { value: "open" });
  put(server, "oauthDcr", { value: "on", source: "environment" });
  const preview = await config(server)("unset", "signInDomains", "createPolicy", "--dry-run", "--json");
  expect(writes(server)).toEqual([]);
  const { value } = await config(server)("unset", "signInDomains", "createPolicy", "--yes", "--json");
  expect(value).toMatchObject({ changed: true, changedKeys: expect.arrayContaining(["signInDomains", "createPolicy"]), settings: [{ value: ["env.example"], source: "environment", updatedAt: null }, { value: "open", source: "environment" }] });
  expect(value.effects).toEqual(preview.value.effects);
  expect(value.effects.join("\n")).toMatch(/^signInDomains: added env\.example; removed saved\.example \(from RESLOPE_SIGN_IN_DOMAINS or its default\)\ncreatePolicy: stays open\. RESLOPE_CREATE_POLICY or its default decides again\./);
  expect(await config(server)("unset", "signInDomains", "--yes", "--json")).toMatchObject({ code: 0, value: { changed: false } });
  // A saved value that the server cannot use is removed too.
  expect(await config(server)("unset", "oauthDcr", "--yes", "--json")).toMatchObject({ value: { changed: true, settings: [{ updatedAt: null }] } });
  expect(writes(server)).toHaveLength(2);
});

it("saving the value of the environment is a change: the variable no longer decides", async ({ server }) => {
  const { value } = await config(server)("set", "createPolicy=open", "--yes", "--json");
  expect(value).toMatchObject({ changed: true, before: [{ source: "environment" }], settings: [{ source: "saved", value: "open" }], effects: ["createPolicy: stays open. It is saved on the server now, so RESLOPE_CREATE_POLICY no longer decides."] });
});

it("asks in a terminal with old and new values, and stops elsewhere before it reads anything", async ({ server }) => {
  const asked: string[] = [], answering = (answer: string) => config(server, { ask: async question => { asked.push(question); return answer; } });
  for (const command of [["set", "createPolicy=token"], ["unset", "createPolicy"]]) for (const stopped of [await config(server)(...command), await answering("yes")(...command, "--json")]) {
    expect(stopped).toMatchObject({ code: 2, out: "" });
    expect(stopped.err).toContain("--yes");
  }
  expect(server.state.requests).toEqual([]);
  for (const answer of ["", "n"]) expect(await answering(answer)("set", "signInEmails=ann@example.com")).toMatchObject({ code: 1, out: "", err: "Nothing was changed." });
  expect(writes(server)).toEqual([]);
  put(server, "createPolicy", { value: nasty });
  expect(await answering("yes")("set", "createPolicy=token")).toMatchObject({ code: 0, err: "", out: expect.stringMatching(/^Settings changed: createPolicy\n {2}createPolicy: Eve/) });
  expect(asked[0]).toMatch(/^Change the settings of this server for everybody\?\nsignInEmails: added ann@example\.com\n[^]*Type yes to go on: $/);
  expect(asked.at(-1)).toMatch(/createPolicy: Eve \[2J 31m root {2}→ token/);
  for (const question of asked) expect(question).not.toMatch(controls);
});

it("sends nothing when a setting changed during the question", async ({ server }) => {
  const initial = server.state.settings;
  const during = async (change: () => void, ...args: string[]) => {
    server.state.settings = initial;
    return config(server, { ask: async () => { change(); return "yes"; } })(...args);
  };
  expect(await during(() => put(server, "createPolicy", { value: "login" }), "set", "createPolicy=token")).toMatchObject({ code: 4, out: "", err: expect.stringContaining("createPolicy = login (saved on the server)") });
  expect(await during(() => put(server, "createPolicy", { value: "open" }), "set", "createPolicy=token")).toMatchObject({ code: 4, out: "" });
  // What the question said about signing in depends on the lists too.
  expect(await during(() => put(server, "signInDomains", { value: "" }), "set", "signInPolicy=restricted")).toMatchObject({ code: 4, out: "", err: expect.stringContaining("signInDomains = (empty)") });
  expect(writes(server)).toEqual([]);
  expect(await during(() => put(server, "createPolicy", { value: "token" }), "set", "createPolicy=token")).toMatchObject({ code: 0, out: expect.stringMatching(/^Nothing changed/) });
  expect(writes(server)).toEqual([]);
  // Another setting does not matter.
  expect(await during(() => put(server, "oauthDcr", { value: "off" }), "set", "createPolicy=token")).toMatchObject({ code: 0 });
  expect(setting(server, "oauthDcr").value).toBe("off");
});

it("compares the answer with what was asked, and reports what the server lists as changed", async ({ server }) => {
  const answer = (reply: object) => config(server, { intercept: method => method === "PUT" ? Response.json(reply) : undefined })("set", "createPolicy=token", "--yes", "--json");
  const saved = (value: string) => server.state.settings.map(row => row.key === "createPolicy" ? { ...row, value, source: "console", updatedAt: 9 } : row);
  expect(await answer({ settings: saved("login"), changed: ["createPolicy"] })).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringMatching(/was saved, but.*createPolicy = login/) } });
  // Somebody else saved the same between the reading and the writing.
  expect(await answer({ settings: saved("token"), changed: [] })).toMatchObject({ code: 0, value: { changed: false, settings: [{ value: "token" }] } });
});

it("says when nobody knows whether a change was saved, and does not send it twice", async ({ server }) => {
  for (const broken of [() => Response.json({ error: "internal error" }, { status: 500 }), () => { throw new TypeError("connection lost"); }, () => new Response(null, { status: 204 }), () => Response.json({ settings: [] })]) {
    let sent = 0;
    const admin = config(server, { intercept: method => { if (method !== "GET") { sent++; return broken(); } } });
    for (const args of [["set", "createPolicy=token"], ["unset", "createPolicy"]]) {
      put(server, "createPolicy", { value: "login" });
      expect(await admin(...args, "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/may have been saved. You can repeat/) } });
    }
    expect(sent).toBe(2);
  }
});

it("passes on the refusal and says who may", async ({ server }) => {
  const personal = server.token("ann@example.com");
  for (const command of [["get"], ["set", "createPolicy=token", "--yes"], ["unset", "createPolicy", "--dry-run"]])
    expect(await config(server, { token: personal })(...command, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "administrator_required", message: expect.stringContaining("only the operator token") } });
});

it("says what the settings do to people, apps and artifacts that are there already", async ({ server }) => {
  expect(await effects(server, "createPolicy=token")).toMatch(/personal tokens and their connected apps are refused from now on[^]*can still save new versions/);
  expect(await effects(server, "createPolicy=login")).toMatch(/without an account stops/);
  expect(await effects(server, "anonSiteTtlDays=30")).toMatch(/for 30 days, also those that exist today[^]*undelete/);
  expect(await effects(server, "auditRetentionDays=90")).toMatch(/older than 90 days for good[^]*does not bring back/);
  expect(await effects(server, "oauthClientHosts=chatgpt.com")).toMatch(/connected already[^]*within an hour[^]*at most 90 days/);
  expect(await effects(server, "oauthDcr=off")).toMatch(/for the first time[^]*can connect again/);
  expect(await effects(server, "oauthAppSchemes=zed")).toMatch(/new schemes/);
  put(server, "oauthAppSchemes", { value: "zed,windsurf" });
  expect(await effects(server, "oauthAppSchemes=zed")).toMatch(/removed windsurf\n {2}Programs that return to a scheme that is gone/);
});

it("says who can no longer sign in, and warns when that is everybody", async ({ server }) => {
  const lockout = /locks out everybody, also the administrators/, signedIn = /people who are signed in.*refused within about half a minute/;
  // The environment lets one domain in.
  expect(await effects(server, "signInPolicy=restricted")).toMatch(signedIn);
  expect(await effects(server, "signInPolicy=restricted")).not.toMatch(lockout);
  expect(await effects(server, "signInPolicy=restricted", "signInDomains=,")).toMatch(lockout);
  // While everybody may sign in, the lists change nothing.
  expect(await effects(server, "signInDomains=,")).toMatch(/nobody's access changes now/);

  put(server, "signInPolicy", { value: "restricted" });
  expect(await effects(server, "signInDomains=,")).toMatch(lockout);
  expect(await effects(server, "signInDomains=,", "signInEmails=ann@example.com")).not.toMatch(lockout);
  const more = await effects(server, "signInEmails=ann@example.com");
  expect(more).toMatch(/come in as guests/);
  expect(more).not.toMatch(signedIn);
  expect(await effects(server, "signInDomains=other.example")).toMatch(signedIn);
  expect(await effects(server, "signInPolicy=open")).toMatch(/full member[^]*work again/);
  expect(await effects(server, "createPolicy=token")).not.toMatch(/sign in that/);
});
