import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { authorizationConsoleApi } from "./fixtures/authorization-console-api";
import { openScreen } from "./fixtures/screen";

const DIALOG = ".ds-dialog", FIND = 'input[placeholder="Search by name"]', MEMBER = 'input[placeholder="Name or email"]';
type Call = { method: string; path: string };
const to = (method: string, end: string) => (call: Call) => call.method === method && call.path.endsWith(end);

describe.skipIf(!process.env.E2E_CHROME)("Authorization console in the browser", () => {
  const api = authorizationConsoleApi();
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;

  beforeAll(async () => { screen = await openScreen("test/fixtures/authorization-console.tsx", api.handle); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(screen.origin);
    await option(".authorization-resource", "s1");
  });
  const option = (select: string, value: string) => page.waitForSelector(`${select} option[value="${value}"]`);
  const click = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`).click();
  const shows = (wanted: string) => page.waitForFunction(value => document.body.textContent!.includes(value), {}, wanted);
  const text = (selector = "body") => page.$eval(selector, node => node.textContent!);
  const closed = () => page.waitForSelector(DIALOG, { hidden: true });
  const rows = () => page.$$eval(".authorization-list tbody tr", list => list.map(row => [...row.children].slice(0, 2).map(cell => cell.textContent)));
  const manage = async () => {
    await page.select(".authorization-resource", "s1");
    await page.type('input[placeholder="Why are you changing access?"]', "Quarterly review");
    await click("Manage authorization");
    await shows("Ben Cole");
  };
  const role = async (value: string) => { await option(".authorization-role", value); await page.select(".authorization-role", value); };

  it("asks for a reason before it shows or changes anything", async () => {
    await page.select(".authorization-resource", "s1");
    expect(await page.$eval(".authorization-reason button", node => (node as HTMLButtonElement).disabled)).toBe(true);
    await manage();
    expect(await rows()).toEqual([["Ben ColeIndividual member", "Editor"], ["Sample WorkspaceAll members of this workspace", "Viewer"]]);
    expect(api.calls.filter(call => !call.path.endsWith("/resources")).every(call => call.reason === "Quarterly review")).toBe(true);
    await page.select(".authorization-type", "tenant");
    await page.waitForSelector(".authorization-panel", { hidden: true });
    expect(await page.$eval(".authorization-reason button", node => (node as HTMLButtonElement).disabled)).toBe(true);
  });

  it("grants a role to a member that was found by name", async () => {
    await manage();
    await click("Add authorization");
    await page.type(MEMBER, "cleo");
    await page.waitForFunction(() => document.querySelectorAll('input[name="authorization-member"]:enabled').length === 1);
    await page.locator('label:has(input[value="cleo"])').click();
    await role("commenter");
    await click("Save authorization");
    await closed();
    await shows("Authorization saved");
    expect(api.writes()).toMatchObject([{ method: "POST", body: { resource: { type: "site", id: "s1" }, subject: { type: "user", id: "cleo" }, roleId: "commenter" } }]);
    expect(await rows()).toContainEqual(["Cleo DiazIndividual member", "Commenter"]);
  });

  it("offers wider audiences with a warning and only the roles they may have", async () => {
    await manage();
    await click("Add authorization");
    await page.select(`${DIALOG} select`, "everyone");
    await shows("This includes people outside your workspace.");
    await option(".authorization-role", "commenter");
    expect(await page.$$eval(".authorization-role option", list => list.map(node => node.value))).toEqual(["", "viewer", "commenter"]);
    await role("viewer");
    await click("Save authorization");
    await closed();
    await click("Add authorization");
    await page.select(`${DIALOG} select`, "tenant");
    await role("editor");
    await click("Save authorization");
    await closed();
    expect(api.writes().map(call => call.body!.subject)).toEqual([{ type: "everyone" }, { type: "tenant", id: "t1" }]);
  });

  it("changes and revokes a grant against the revision that was shown", async () => {
    await manage();
    await click("Edit");
    await role("viewer");
    await click("Save authorization");
    await closed();
    await click("Edit");
    await click("Revoke authorization");
    await shows("Authorization revoked");
    expect(api.writes()).toMatchObject([{ method: "PATCH", body: { roleId: "viewer", expectedRevision: 1 } }, { method: "DELETE", body: { expectedRevision: 2 } }]);
    expect(await rows()).toHaveLength(1);
  });

  it("refreshes the grants after a refusal, so that the change can be made again", async () => {
    await manage();
    api.changeElsewhere();
    await click("Edit");
    await role("viewer");
    await click("Save authorization");
    await shows("The authorization changed");
    await click("Cancel");
    await closed();
    await click("Edit");
    await role("viewer");
    await click("Save authorization");
    await shows("Authorization saved");
    expect(api.writes().map(call => call.body!.expectedRevision)).toEqual([1, 2]);
  });

  it("does not report a saved grant as failed when only the new list could not be loaded", async () => {
    await manage();
    await click("Edit");
    await role("viewer");
    api.refuse(503, to("GET", "/bindings"));
    await click("Save authorization");
    await closed();
    await shows("Authorization saved");
    await shows("Refused");
  });

  it("does not claim that nobody matches when the member search failed, and recovers", async () => {
    await manage();
    await click("Add authorization");
    await shows("Ada Berg");
    api.refuse(503, to("GET", "/subjects"));
    await page.type(MEMBER, "c");
    await shows("Refused");
    expect(await text(DIALOG)).not.toMatch(/No matching members|Ada Berg/);
    await page.type(MEMBER, "l");
    await shows("Cleo Diaz");
    expect(await text(DIALOG)).not.toContain("Refused");
  });

  it("keeps showing which site is managed when a new search does not find it", async () => {
    await manage();
    await page.type(FIND, "report");
    await page.waitForNetworkIdle({ idleTime: 200 });
    expect(await page.$eval(".authorization-resource", node => (node as HTMLSelectElement).selectedOptions[0].textContent)).toBe("Pricing and plans · pricing");
  });

  it("removes a search error once a search works again", async () => {
    api.refuse(503, to("GET", "/resources"));
    await page.type(FIND, "q");
    await shows("Refused");
    await page.type(FIND, "u");
    await page.waitForFunction(() => !document.querySelector('.authorization-resource option[value="s1"]'));
    expect(await text()).not.toContain("Refused");
  });

  it("loads more sites, grants and members", async () => {
    api.setup({ pageSize: 1 });
    await page.type(FIND, "r");
    await page.waitForFunction(() => document.querySelectorAll(".authorization-resource option").length === 2);
    await click("Load more");
    await option(".authorization-resource", "s2");
    await manage();
    await click("Load more");
    await shows("Sample Workspace");
    await click("Add authorization");
    await shows("Ada Berg");
    await page.locator(`${DIALOG} ::-p-text(Load more)`).click();
    await page.waitForSelector('input[value="ben"]');
  });
});
