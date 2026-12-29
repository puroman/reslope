import { mkdir } from "node:fs/promises";
import puppeteer, { type Browser, type Frame } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { starters } from "@/lib/template-library/starters";

const evidence = ".data/templates/starters";

async function inSandbox(browser: Browser, html: string, width: number, exercise: (frame: Frame) => Promise<void>, preview = false) {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(String(error)));
  page.on("request", request => errors.push(request.url()));
  try {
    page.setDefaultTimeout(5000);
    await page.setViewport({ width, height: preview ? 240 : width === 375 ? 812 : 800, hasTouch: width <= 375 });
    const sandbox = preview ? "" : "allow-scripts allow-forms";
    await page.setContent(`<iframe sandbox="${sandbox}" style="position:fixed;inset:0;width:100%;height:100%;border:none"></iframe>`);
    const iframe = (await page.$("iframe"))!;
    await iframe.evaluate((el, source) => { el.srcdoc = source; }, html);
    const frame = (await iframe.contentFrame())!;
    await frame.waitForSelector("main");
    const overflow = () => frame.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(errors).toEqual([]);
    expect(await overflow()).toBe(0);
    await exercise(frame);
    expect(await overflow()).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}

function withBridge(id: string, bridge: string) {
  const html = starters.find(starter => starter.id === id)!.files["index.html"];
  return html.replace("<head>", "<head><script>" + bridge + "</script>");
}

async function exercise(id: string, frame: Frame) {
  const click = (selector: string) => frame.click(selector);
  const read = (selector: string) => frame.$eval(selector, element => element.textContent);
  const choose = (selector: string, value: string) => frame.select(selector, value);
  const fill = async (selector: string, value: string) => {
    await frame.$eval(selector, (field, text) => {
      (field as HTMLInputElement).value = text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  };
  switch (id) {
    case "slide-deck":
      await click("#next");
      expect(await read("article:not([hidden]) h2")).toContain("handoff");
      await frame.page().keyboard.press("End");
      expect(await frame.$eval("#next", el => el.hasAttribute("disabled"))).toBe(true);
      await click("#prev");
      await frame.page().keyboard.press("Home");
      expect(await frame.$eval("#prev", el => el.hasAttribute("disabled"))).toBe(true);
      break;
    case "report":
      await click('[data-region="West"]');
      expect(await read("#revenue")).toContain("84,000");
      expect(await frame.$eval("summary", el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await click("summary");
      expect(await frame.$("details[open]")).toBeTruthy();
      break;
    case "crm":
      await fill("#search", "absent");
      expect(await read("#accounts")).toContain("No matching");
      await fill("#search", "Juniper");
      await click("#accounts button");
      await choose("#stage", "Won");
      await fill("#note", "Call <team>");
      await click("#save");
      expect(await read("#accounts")).toContain("Won");
      expect(await read("#accounts")).toContain("Call <team>");
      break;
    case "erm":
      await click('[data-impact="5"][data-likelihood="4"]');
      expect(await read("#register")).toContain("Supplier");
      await click("#register button");
      await choose("#likelihood", "1");
      expect(await read("#rating")).toContain("5");
      await click("#apply");
      expect(await read("#register")).toContain("No risks");
      await click("#all");
      expect(await read("#register")).toContain("Supplier");
      break;
    case "erp":
      await fill("#units", "100");
      expect(await read("#shortfall")).toContain("180");
      await click("#order");
      expect(await read("#shortfall")).toContain("0");
      expect(await read("#purchases")).toContain("180");
      break;
    case "project-tracker":
      await fill("#task", "Arrange demo");
      await click("#add");
      expect(await read("#board")).toContain("Arrange demo");
      await choose("#board select", "Done");
      expect(await read("#progress")).toContain("3 of 7");
      break;
    case "kpi-dashboard":
      await click('[data-metric="Retention"]');
      expect(await read("#chart")).toContain("%");
      await click("#chart button");
      expect(await read("#detail")).toContain("Jan");
      break;
    case "product-roadmap":
      await choose("#team", "Platform");
      expect(await read("#timeline")).not.toContain("Onboarding");
      await click("#timeline button");
      expect(await read("#milestone")).toContain("API");
      break;
    case "meeting-notes":
      await click("#actions input");
      expect(await read("#count")).toContain("2 of 3");
      await fill("#decision", "Ship on Friday");
      await click("#record");
      expect(await read("#decisions")).toContain("Ship on Friday");
      break;
    case "incident-review":
      await click("#events button:last-child");
      expect(await read("#evidence")).toContain("Recovered");
      await click("#followup input");
      expect(await read("#remaining")).toContain("1 open");
      break;
    case "budget-planner":
      await fill("#budget", "4000");
      expect(await read("#balance")).toBe("$2,000 over budget");
      await fill("#costs input", "0");
      expect(await read("#balance")).toBe("$400 left");
      await fill("#budget", "-1");
      expect(await read("#balance")).toContain("Enter whole dollars");
      await click("#reset-scenario");
      expect(await read("#balance")).toBe("$1,500 left");
      break;
    case "service-intake":
      await fill("#request", "Replace <screen>");
      await choose("#category", "Hardware");
      await click("#submit");
      expect(await read("#queue")).toContain("Replace <screen>");
      await click("#queue button");
      expect(await read("#queue article:first-child")).toContain("In progress");
      break;
    case "linear-triage":
      await click("#unassigned");
      expect(await read("#issues")).not.toContain("Mina");
      await fill("#find", "absent");
      expect(await read("#issues")).toContain("No matching");
      break;
    default: throw Error("Missing interaction for " + id);
  }
}

describe.skipIf(!process.env.E2E_CHROME)("starter previews", () => {
  let browser: Browser;
  beforeAll(async () => {
    if (process.env.STARTER_SCREENSHOTS) await mkdir(evidence, { recursive: true });
    browser = await puppeteer.launch({
      executablePath: process.env.E2E_CHROME, headless: true, args: process.env.CI ? ["--no-sandbox"] : [],
    });
  });
  afterAll(async () => browser?.close());

  for (const width of [1200, 375]) {
    it.each(starters)("$id at " + width, async starter => {
      await inSandbox(browser, starter.files["index.html"], width, async frame => {
        if (process.env.STARTER_SCREENSHOTS) {
          await frame.page().screenshot({ path: evidence + "/" + starter.id + "-" + width + ".png" });
        }
        await exercise(starter.id, frame);
      });
    });
  }

  it.each(starters)("$id stays readable in the scriptless gallery", async starter => {
    const policy = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;
    await inSandbox(browser, policy + starter.previewHtml, 320, async frame => {
      expect(await frame.$eval("h1", el => el.getBoundingClientRect().top)).toBeLessThan(240);
      if (process.env.STARTER_SCREENSHOTS) {
        await frame.page().screenshot({ path: evidence + "/" + starter.id + "-preview.png" });
      }
    }, true);
  });

  it("shows a Linear snapshot safely, handles refresh throttling and accepts an empty snapshot", async () => {
    const html = withBridge("linear-triage", `
      let emit;
      const issue = { identifier: "FG-1", title: "<img onerror=alert(1)>", priority: 2 };
      const capabilities = {
        db: { doc(path) {
          if (path !== "live/backlog") throw Error("Unexpected path");
          return { onSnapshot(callback) {
            emit = issues => callback({ data: () => ({ issues, truncated: true }) });
            emit([issue]);
          }};
        }},
        user: { isOwner: () => true },
        connectors: { run(name) {
          if (name !== "linear") throw Error("Unexpected connector");
          emit([]);
          throw { code: "rate_limited" };
        }}
      };
      window.reslope = { use: name => capabilities[name] };
    `);
    await inSandbox(browser, html, 375, async frame => {
      await frame.waitForSelector("#refresh", { visible: true });
      expect(await frame.$eval("#source", el => el.textContent)).toContain("Partial results");
      expect(await frame.$eval("#issues", el => el.textContent)).toContain("<img onerror=alert(1)>");
      expect(await frame.$("#issues img")).toBeNull();
      await frame.click("#refresh");
      expect(await frame.$eval("#status", el => el.textContent)).toContain("minute");
      expect(await frame.$eval("#issues", el => el.textContent)).toContain("No issues");
      expect(await frame.$eval("#refresh", el => el.hasAttribute("disabled"))).toBe(false);
    });
  });

  it("requires an explicit switch before writing requests and never sends the samples", async () => {
    const html = withBridge("service-intake", `
      let ticket, emit;
      const collection = {
        orderBy() { return this; }, limit() { return this; },
        onSnapshot(callback) {
          emit = () => callback({ docs: ticket ? [{ id: "1", data: () => ticket }] : [] });
          emit();
        },
        add(data) { ticket = data; emit(); }
      };
      const capabilities = {
        user: { can: (op, path) => op === "write" && path === "tickets" },
        db: {
          collection: name => name === "tickets" && collection,
          doc: path => ({ update(changes) {
            if (path !== "tickets/1") throw Error("Wrong ticket");
            Object.assign(ticket, changes);
            emit();
          }})
        }
      };
      window.reslope = { use: name => capabilities[name] };
    `);
    await inSandbox(browser, html, 375, async frame => {
      await frame.waitForSelector("#open", { visible: true });
      await frame.click("#open");
      expect(await frame.$eval("#queue", el => el.textContent)).toContain("No requests");
      await frame.type("#request", "Monitor stand");
      await frame.click("#submit");
      expect(await frame.$eval("#queue", el => el.textContent)).toContain("Monitor stand");
      await frame.click("#queue button");
      expect(await frame.$eval("#queue", el => el.textContent)).toContain("In progress");
      expect(await frame.$eval("#message", el => el.textContent)).toContain("Saved");
    });
  });
});
