import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { organisationsApi } from "./fixtures/organisations-api";
import type { Call } from "./fixtures/recorded-api";
import { openScreen } from "./fixtures/screen";

const directory = (call: Call) => call.method === "GET" && call.path === "/api/v1/tenants";
const memberList = (call: Call) => call.method === "GET" && call.path.endsWith("/members");
const write = (call: Call) => call.method !== "GET";
const names = (count: number) => Array.from({ length: count }, (_, index) => `Person ${String(index + 1).padStart(2, "0")}`);

describe.skipIf(!process.env.E2E_CHROME)("Organisation screens in the browser", () => {
  const api = organisationsApi();
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;

  beforeAll(async () => { screen = await openScreen("test/fixtures/organisations.tsx", api.handle); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(20_000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  });
  const open = (path: string) => page.goto(screen.origin + path);
  const press = (name: string, role = "button", within = "") => page.locator(`${within} ::-p-aria([name="${name}"][role="${role}"])`).click();
  const inDialog = (name: string) => press(name, "button", "[role=dialog]");
  const closed = () => page.waitForSelector("[role=dialog]", { hidden: true });
  const says = (text: string, where = "body") => page.waitForFunction((scope, wanted) => document.querySelector(scope)?.textContent?.includes(wanted), {}, where, text);
  const text = (where = "main") => page.$eval(where, element => element.textContent!);
  const rows = () => page.$$eval("tbody tr", list => list.map(row => row.querySelector("th")?.firstChild?.textContent ?? row.textContent!));
  const shows = (...wanted: string[]) => page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll("tbody tr")]
    .map(row => row.querySelector("th")?.firstChild?.textContent ?? row.textContent)) === expected, {}, JSON.stringify(wanted));
  const role = (name: string) => `select[aria-label="Role for ${name}"]`;
  async function openMembers(path = "/admin/tenants/design") {
    await open(path);
    await press("Members", "tab");
    await page.waitForSelector("tbody select");
  }

  // Give React a paint while the server holds the response.
  const paint = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  describe("members", () => {
    it("leaves room for every member role and for row padding beside the settings menu", async () => {
      await openMembers("/tenants");
      // The standalone fixture omits the settings sidebar and page gutters.
      await page.addStyleTag({ content: "main { padding-inline: 16px; } @media (min-width: 721px) { main { margin-inline-start: 192px; } }" });
      for (const width of [1280, 900, 768, 721, 390]) {
        await page.setViewport({ width, height: 900 });
        const layout = await page.evaluate(() => {
          const table = document.querySelector<HTMLTableElement>(".tenant-member-list")!;
          const frame = table.parentElement!;
          const selects = [...table.querySelectorAll("select")];
          const natural = selects[0].cloneNode(true) as HTMLSelectElement;
          natural.style.cssText = "position: absolute; width: max-content; visibility: hidden";
          table.parentElement!.append(natural);
          const wanted = natural.offsetWidth;
          natural.remove();
          const padding = [...table.querySelectorAll("tbody :is(th,td)")].every(cell => {
            const style = getComputedStyle(cell);
            return parseFloat(style.paddingTop) > 0 && parseFloat(style.paddingBottom) > 0;
          });
          return {
            fits: frame.scrollWidth <= frame.clientWidth && document.documentElement.scrollWidth <= innerWidth,
            fullRole: selects.every(select => select.offsetWidth >= wanted),
            padding,
          };
        });
        expect.soft(layout.fits, `table at ${width}`).toBe(true);
        expect.soft(layout.fullRole, `role at ${width}`).toBe(true);
        if (width > 720) expect.soft(layout.padding, `padding at ${width}`).toBe(true);
      }
    });

    it("fits the organisation picker, heading, tabs and add form on desktop", async () => {
      await openMembers("/tenants");
      const layout = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const title = rect(".tenant-detail-title");
        return {
          above: title.top - rect(".tenant-settings > .ds-field").bottom,
          below: rect(".tenant-settings [role=tablist]").top - title.bottom,
          fields: [...document.querySelectorAll(".tenant-member-add :is(input, select, button)")].map(el => {
            const { top, height } = el.getBoundingClientRect();
            return Math.round(top + height / 2);
          }),
        };
      });
      expect.soft(layout.above).toBeGreaterThan(0);
      expect.soft(layout.below).toBeGreaterThan(0);
      expect(new Set(layout.fields).size).toBe(1);
    });

    it("fits the full member row including Remove on a phone", async () => {
      await page.setViewport({ width: 390, height: 844 });
      await openMembers("/tenants");
      const fits = await page.evaluate(() => {
        const table = document.querySelector(".tenant-members table")!;
        const frame = table.parentElement!;
        return frame.scrollWidth <= frame.clientWidth && document.documentElement.scrollWidth <= innerWidth
          && [...table.querySelectorAll("button")].every(button => button.getBoundingClientRect().right <= innerWidth);
      });
      expect(fits).toBe(true);
    });

    it("keeps the rows visible and locked during a slow refresh after a promotion", async () => {
      await openMembers();
      const read = api.hold(memberList);
      try {
        await page.select(role("Jae"), "admin");
        await read.arrived;
        await paint();
        expect(await rows()).toEqual(["Ana", "Jae", "Mira", "Noor", "Omar"]);
        expect(await page.$(".tenant-members :is(input, select, button):enabled")).toBeNull();
      } finally { read.release(); }
      await says("Saved");
      expect(await page.$eval(role("Jae"), el => (el as HTMLSelectElement).value)).toBe("admin");
    });

    it("explains who cannot be changed or removed, and why", async () => {
      await openMembers();
      await shows("Ana", "Jae", "Mira", "Noor", "Omar");
      const table = await page.$$eval("tbody tr", list => list.map(row => ({
        role: row.querySelector("select")!.disabled ? "fixed" : "open", remove: row.querySelector("button")!.disabled ? "blocked" : "open",
        notes: [...row.querySelectorAll("td .tenant-sub, .tenant-block-reason")].map(note => note.textContent),
      })));
      expect(table).toEqual([
        { role: "fixed", remove: "blocked", notes: ["Last active administrator", "Assign another active administrator first."] },
        { role: "open", remove: "open", notes: [] },
        { role: "open", remove: "blocked", notes: ["Transfer owned artifacts before removing this member."] },
        { role: "open", remove: "blocked", notes: ["Change this user's default publishing tenant first."] },
        { role: "fixed", remove: "open", notes: [] },
      ]);
    });

    it("locks everything while the organisation is disabled", async () => {
      await openMembers("/admin/tenants/archive");
      await shows("Ana", "Jae", "Mira", "Noor", "Omar");
      expect(await page.$$eval(".tenant-members :is(select, input, button)", list => list.every(control => (control as HTMLButtonElement).disabled))).toBe(true);
      expect(await text(".tenant-members")).toContain("Enable this tenant before changing members.");
    });

    it("adds a member, changes a role and removes a member after a confirmation", async () => {
      await openMembers();
      await page.locator("input[type=email]").fill(" lin@team.example ");
      await press("Add member");
      await shows("Ana", "Jae", "Lin", "Mira", "Noor", "Omar");
      await page.waitForFunction(() => { const input = document.querySelector<HTMLInputElement>("input[type=email]")!; return !input.disabled && !input.value; });
      await page.select(role("Jae"), "admin");
      await page.waitForFunction(selector => document.querySelector<HTMLSelectElement>(selector)?.disabled === false, {}, role("Ana"));
      await page.locator("tbody tr:nth-child(3) button").click();
      await says("This removes membership and personal artifact grants in this tenant.", "[role=dialog]");
      expect(api.writes()).toHaveLength(2);
      await inDialog("Remove");
      await shows("Ana", "Jae", "Mira", "Noor", "Omar");
      await closed();
      expect(api.writes().map(call => [call.method, call.path, call.body])).toEqual([
        ["PUT", "/api/v1/tenants/design/members", { email: "lin@team.example", role: "member" }],
        ["PUT", "/api/v1/tenants/design/members", { userId: "u-jae", role: "admin" }],
        ["PUT", "/api/v1/tenants/design/members", { userId: "u-lin", role: null }],
      ]);
    });

    it("keeps the role when the server refuses, and Retry brings what another administrator changed", async () => {
      await openMembers();
      await shows("Ana", "Jae", "Mira", "Noor", "Omar");
      api.remove("Mira");
      api.refuse(403, write);
      await page.select(role("Mira"), "admin");
      await says("Refused");
      expect(await page.$eval(role("Mira"), select => (select as HTMLSelectElement).value)).toBe("member");
      await press("Retry");
      await shows("Ana", "Jae", "Noor", "Omar");
      expect(await text()).not.toContain("Refused");
    });

    it("tells an administrator who gives up the role that it was saved and that the list is closed to them", async () => {
      api.people(["Jae"], { role: "admin" });
      await openMembers();
      await shows("Ana", "Jae");
      api.refuse(403, memberList);
      await page.select(role("Jae"), "member");
      await says("Refused");
      await says("Saved");
      expect(api.member("Jae")!.role).toBe("member");
      expect(await page.$(".tenant-members :is(input, select):enabled")).toBeNull();
    });

    it("closes the confirmation once the member is removed, also when the list cannot be read again", async () => {
      await openMembers();
      await page.locator("tbody tr:nth-child(2) button").click();
      api.refuse(503, memberList);
      await inDialog("Remove");
      await closed();
      await says("Refused");
      expect(await page.$(role("Jae"))).toBeNull();
      expect(await text()).toContain("Saved");
      await press("Retry");
      await shows("Ana", "Mira", "Noor", "Omar");
    });

    it("does not leave Saved next to a later refusal", async () => {
      await openMembers();
      await page.select(role("Jae"), "admin");
      await says("Saved");
      api.refuse(403, write);
      await page.locator("input[type=email]").fill("lin@team.example");
      await press("Add member");
      await says("Refused");
      expect(await text()).not.toContain("Saved");
    });

    it("does not leave an old refusal next to a later success", async () => {
      await openMembers();
      api.refuse(403, write);
      await page.select(role("Mira"), "admin");
      await says("Refused");
      await page.locator("tbody tr:nth-child(2) button").click();
      await inDialog("Remove");
      await shows("Ana", "Mira", "Noor", "Omar");
      await closed();
      expect(await text()).not.toContain("Refused");
    });

    it("refreshes the active list when a promotion finishes after switching away and back", async () => {
      api.roles({ init: "admin", design: "admin" });
      await openMembers("/tenants");
      const promotion = api.hold(write);
      try {
        await page.select(role("Jae"), "admin");
        await promotion.arrived;
        for (const [id, name] of [["design", "Design guild"], ["init", "Sample Team"]]) {
          await page.select(".tenant-settings > .ds-field select", id);
          await says(name, ".tenant-detail-title");
          await press("Members", "tab");
          await page.waitForSelector(role("Jae"));
        }
      } finally { promotion.release(); }
      await page.waitForFunction(selector => document.querySelector<HTMLSelectElement>(selector)?.value === "admin", {}, role("Jae"));
    });

    it("returns focus to the role control after a change", async () => {
      await openMembers();
      await page.focus(role("Jae"));
      await page.select(role("Jae"), "admin");
      await says("Saved");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Role for Jae");
    });

    it("stays on the page of the member whose role was changed", async () => {
      api.people(names(29));
      await openMembers();
      await press("Next");
      await says("26–30 / 30");
      await page.select(role("Person 29"), "admin");
      await says("Saved");
      expect(await text(".admin-pager")).toContain("26–30 / 30");
    });

    it("goes back a page when the last member on it is removed", async () => {
      api.people(names(50));
      await openMembers();
      await press("Next");
      await press("Next");
      await shows("Person 50");
      await page.locator("tbody button").click();
      await inDialog("Remove");
      await says("26–50 / 50");
      await closed();
      expect.soft(await page.evaluate(() => document.activeElement?.closest(".tenant-members") != null)).toBe(true);
      await page.locator("input[type=email]").fill("zed@team.example");
      await press("Add member");
      await says("/ 51", ".admin-pager");
      expect(await text(".admin-pager")).toContain("26–50 / 51");
    });

    it("keeps the search field while a search is on", async () => {
      api.people(names(10));
      await openMembers();
      await page.locator("input[type=search]").fill("Person 04");
      await shows("Person 04");
      await page.locator("tbody button").click();
      await inDialog("Remove");
      await shows("No members match.");
      await page.click("input[type=search]", { count: 3 });
      await page.keyboard.press("Backspace");
      await page.waitForFunction(() => document.querySelectorAll("tbody tr").length === 10);
    });

    it("names the account in the confirmation when it has no name or address", async () => {
      api.people(["Jae"], { display_name: null, email: null });
      await openMembers();
      await page.locator("tbody tr:nth-child(2) button").click();
      await says("u-jae", "[role=dialog]");
    });
  });

  describe("settings of an organisation", () => {
    const picker = ".tenant-settings > .ds-field select";
    it("keeps keyboard focus in the picker during a slow access check", async () => {
      await open("/tenants");
      await says("Sample Team", ".tenant-detail-title");
      await press("Members", "tab");
      await page.waitForSelector(role("Jae"));
      const read = api.hold(directory);
      try {
        await page.focus(picker);
        await page.select(picker, "design");
        await read.arrived;
        await paint();
        expect(await page.evaluate(selector => document.activeElement?.matches(selector), picker)).toBe(true);
      } finally { read.release(); }
      await says("Design guild", ".tenant-detail-title");
      await page.waitForSelector(role("Jae"));
    });

    it("keeps the same picker mounted during a slow reload after renaming", async () => {
      await open("/tenants");
      await says("Sample Team", ".tenant-detail-title");
      const original = await page.waitForSelector(picker);
      await press("Rename");
      await page.locator("[role=dialog] input[maxlength]").fill("Studio");
      const read = api.hold(directory);
      try {
        await inDialog("Save tenant changes");
        await read.arrived;
        await paint();
        expect(await original!.evaluate(element => element.isConnected)).toBe(true);
      } finally { read.release(); }
      await says("Studio", ".tenant-detail-title");
      expect(await original!.evaluate(element => element.isConnected)).toBe(true);
    });

    it("lets an organisation administrator rename but not disable", async () => {
      api.roles({ init: "member", design: "admin" });
      await open("/tenants");
      await says("Design guild", ".tenant-detail-title");
      expect(await page.$("main select[aria-label=Tenant]")).toBeNull();
      expect(await page.$$eval(".tenant-settings-sections .ds-row-item button", list => list.map(button => button.textContent))).toEqual(["Rename"]);
    });

    it("sends someone who manages nothing to their own preferences", async () => {
      api.roles({ init: "member" });
      await open("/tenants");
      await says("Tenant settings are available to administrators.");
      expect(await page.$eval(".tenant-settings a", link => link.getAttribute("href"))).toBe("/account?tab=sharing");
      expect(await page.$(".tenant-settings-sections")).toBeNull();
    });

    it("says so when an organisation is no longer theirs", async () => {
      api.roles({ init: "admin", design: "admin" });
      await open("/tenants");
      await says("Sample Team", ".tenant-detail-title");
      api.roles({ init: "admin", design: "member" });
      await page.select(".tenant-settings select", "design");
      await says("Tenant not found");
      expect(await page.$(".tenant-settings-sections")).toBeNull();
    });

    it.each([true, false])("selects a remaining organisation after access is lost during rename (multiple remaining: %s)", async multiple => {
      const others: Record<string, string> = multiple ? { init: "admin", archive: "admin" } : { init: "admin" };
      api.roles({ ...others, design: "admin" });
      await open("/tenants");
      await says("Sample Team", ".tenant-detail-title");
      await page.select(".tenant-settings select", "design");
      await says("Design guild", ".tenant-detail-title");
      await press("Rename");
      await page.locator("[role=dialog] input[maxlength]").fill("Studio");
      api.roles({ ...others, design: "member" });
      await inDialog("Save tenant changes");
      await closed();
      await says("Sample Team", ".tenant-detail-title");
      if (multiple) expect(await page.$eval(".tenant-settings select", el => (el as HTMLSelectElement).value)).toBe("init");
      await press("Rename");
      await says("Rename tenant", "[role=dialog]");
      expect(await page.$eval("[role=dialog] input[maxlength]", el => (el as HTMLInputElement).value)).toBe("Sample Team");
    });

    it("hides stale controls if disabling succeeds but the directory cannot reload", async () => {
      await open("/admin/tenants/design");
      await press("Disable tenant");
      api.refuse(503, directory);
      await inDialog("Disable tenant");
      await closed();
      await says("Refused");
      expect(await text()).toContain("Saved");
      expect(await page.$(".tenant-settings-sections, [role=tab]")).toBeNull();
      await press("Retry");
      await says("Disabled", ".ds-settings-head");
      await press("Members", "tab");
      await page.waitForSelector(role("Jae"));
      expect(await page.$(".tenant-members :is(select, input):enabled")).toBeNull();
    });

    it("shows a new name in the list of organisations too", async () => {
      await open("/tenants");
      await says("Sample Team", ".tenant-detail-title");
      await press("Rename");
      await page.locator("[role=dialog] input[maxlength]").fill(" Studio ");
      await inDialog("Save tenant changes");
      await closed();
      await says("Studio", ".tenant-detail-title");
      expect(await page.$eval(".tenant-settings select", select => (select as HTMLSelectElement).selectedOptions[0].text)).toBe("Studio");
      expect(api.writes().map(call => [call.path, call.body])).toEqual([["/api/v1/tenants/init", { name: "Studio" }]]);
    });

    it("closes the dialog once the name is saved, also when it cannot be read again", async () => {
      await open("/admin/tenants/design");
      await press("Rename");
      await page.locator("[role=dialog] input[maxlength]").fill("Studio");
      api.refuse(503, directory);
      await inDialog("Save tenant changes");
      await closed();
      await says("Refused");
    });

    it("keeps the dialog and what was typed when the server refuses", async () => {
      await open("/admin/tenants/design");
      await press("Rename");
      await page.locator("[role=dialog] input[maxlength]").fill("Studio");
      api.refuse(403, write);
      await inDialog("Save tenant changes");
      await says("Refused", "[role=dialog]");
      expect(await page.$eval("[role=dialog] input[maxlength]", input => (input as HTMLInputElement).value)).toBe("Studio");
    });

    it("tells what disabling affects before it happens", async () => {
      await open("/admin/tenants/design");
      await press("Disable tenant");
      await says("Affected: 9 default publishing accounts and 41 artifacts.", "[role=dialog]");
      expect(api.writes()).toHaveLength(0);
      await inDialog("Disable tenant");
      await closed();
      await says("Disabled", ".ds-settings-head");
      expect(api.writes().map(call => call.body)).toEqual([{ disabled: true }]);
      await open("/admin/tenants/init");
      await says("System workspaces cannot be disabled");
    });
  });

  describe("administration", () => {
    async function fillCreate(slug: string) {
      await press("Create tenant");
      await page.locator('[role=dialog] input[maxlength="100"]').fill("Research");
      await page.locator('[role=dialog] input[maxlength="63"]').fill(slug);
      await page.locator("[role=dialog] input[type=email]").fill("ana@team.example");
    }

    it("distinguishes a pending organisation identifier check from invalid input", async () => {
      await open("/admin/tenants");
      const read = api.hold(call => call.path.endsWith("/availability"));
      try {
        await fillCreate("research");
        await read.arrived;
        expect(await text("[role=dialog] [role=status]")).toBe("Checking availability…");
      } finally { read.release(); }
      await says("Identifier available", "[role=dialog]");
      await page.locator('[role=dialog] input[maxlength="63"]').fill("1");
      await says("Enter a valid identifier", "[role=dialog]");
    });

    it("keeps availability when typing a trailing space", async () => {
      await open("/admin/tenants");
      await fillCreate("research");
      await says("Identifier available", "[role=dialog]");
      await page.focus('[role=dialog] input[maxlength="63"]');
      await page.keyboard.press("End");
      await page.keyboard.press("Space");
      expect(await page.$eval("[role=dialog] button[type=submit]", button => (button as HTMLButtonElement).disabled)).toBe(false);
      await inDialog("Create tenant");
      await closed();
      expect(api.writes()[0].body?.slug).toBe("research");
    });

    it("keeps the tenant table during a slow refresh after creation", async () => {
      await open("/admin/tenants");
      await shows("Anonymous", "Archive 2024", "Design guild", "Sample Team");
      await fillCreate("research");
      await says("Identifier available", "[role=dialog]");
      const read = api.hold(directory);
      try {
        await inDialog("Create tenant");
        await read.arrived;
        await paint();
        expect(await rows()).toContain("Design guild");
      } finally { read.release(); }
      await closed();
      await says("Research", "tbody");
    });

    it("creates an organisation only with a free identifier", async () => {
      await open("/admin/tenants");
      await fillCreate("Design-Guild");
      await says("This workspace identifier is already in use", "[role=dialog]");
      expect(await page.$eval("[role=dialog] button[type=submit]", button => (button as HTMLButtonElement).disabled)).toBe(true);
      await page.locator('[role=dialog] input[maxlength="63"]').fill("research");
      await says("Identifier available", "[role=dialog]");
      await inDialog("Create tenant");
      await closed();
      await says("Tenant created");
      expect(await rows()).toContain("Research");
      expect(api.writes().map(call => call.body)).toEqual([{ name: "Research", slug: "research", adminEmail: "ana@team.example" }]);
    });

    it("waits for a fresh availability check when returning to a previously free identifier", async () => {
      await open("/admin/tenants");
      await fillCreate("research");
      await says("Identifier available", "[role=dialog]");
      // Another administrator claims it while this dialog stays open.
      await page.evaluate(() => fetch("/api/v1/tenants", {
        method: "POST", body: JSON.stringify({ slug: "research", name: "Other team" }),
      }));
      const read = api.hold(call => call.path.endsWith("/availability") && call.query.get("slug") === "research");
      try {
        await page.focus('[role=dialog] input[maxlength="63"]');
        await page.keyboard.press("End");
        await page.keyboard.type("x");
        await page.keyboard.press("Backspace");
        await read.arrived;
        expect(await page.$eval("[role=dialog] button[type=submit]", el => (el as HTMLButtonElement).disabled)).toBe(true);
        expect(await text("[role=dialog]")).not.toContain("Identifier available");
      } finally { read.release(); }
      await says("This workspace identifier is already in use", "[role=dialog]");
      expect(await page.$eval("[role=dialog] button[type=submit]", el => (el as HTMLButtonElement).disabled)).toBe(true);
    });

    it("does not ask to create it again when only the list could not be read", async () => {
      await open("/admin/tenants");
      await fillCreate("research");
      await says("Identifier available", "[role=dialog]");
      api.refuse(503, directory);
      await inDialog("Create tenant");
      await closed();
      await says("Tenant created");
      await press("Retry");
      await says("Research", "tbody");
    });

    it("opens an organisation from its row, but not from the menu that belongs to the row", async () => {
      await open("/admin/tenants");
      await press("Actions for Design guild");
      const menu = await page.waitForSelector("[role=menu]");
      const box = (await menu!.boundingBox())!;
      await page.mouse.click(box.x + 2, box.y + 2);
      await page.mouse.click(5, 5);
      await page.waitForSelector("[role=menu]", { hidden: true });
      expect(await page.title()).toBe("Fixture");
      await page.locator("tbody tr:nth-child(3) td").click();
      expect(await page.title()).toBe("/admin/tenants/design");
      await page.locator("tbody tr:nth-child(1) td").click();
      expect(await page.title()).toBe("/admin/tenants/design");
    });

    it("filters by name, identifier and status", async () => {
      await open("/admin/tenants");
      await shows("Anonymous", "Archive 2024", "Design guild", "Sample Team");
      await page.select(".admin-list select", "disabled");
      await shows("Archive 2024");
      await page.select(".admin-list select", "all");
      await page.locator("input[type=search]").fill("TEAM");
      await shows("Sample Team");
      await page.locator("input[type=search]").fill("nothing");
      await shows("No tenants match.");
    });

    it("moves the default organisation of an account and says how it joins", async () => {
      await open("/admin/users");
      await says("Design guild", "tbody");
      await page.locator("tbody tr:nth-child(2) button").click();
      await press("Change default tenant", "menuitem");
      await page.waitForSelector("[role=dialog] select");
      const save = () => page.$eval("[role=dialog] button[type=submit]", button => (button as HTMLButtonElement).disabled);
      expect(await save()).toBe(true);
      expect(await page.$$eval("[role=dialog] option", list => list.map(option => option.value))).toEqual(["", "design", "init"]);
      await page.select("[role=dialog] select", "design");
      await says("The existing role in the selected tenant will be preserved.", "[role=dialog]");
      await inDialog("Save tenant changes");
      await closed();
      await says("Default publishing tenant updated");
      expect(api.writes().map(call => [call.method, call.path, call.body])).toEqual([["PATCH", "/api/v1/admin/users/u-jae/tenant", { tenantId: "design" }]]);
    });
  });
});
