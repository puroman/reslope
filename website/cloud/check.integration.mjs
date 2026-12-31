import assert from "node:assert/strict";
import { SQL } from "bun";
import { launch, THEMES, WIDTHS } from "../checks/browser.mts";
import { start } from "./server.mjs";

if (!process.env.WAITLIST_TEST_DATABASE_URL) {
  console.log("Set WAITLIST_TEST_DATABASE_URL to test the waitlist.");
  process.exit(0);
}

const sql = new SQL(process.env.WAITLIST_TEST_DATABASE_URL, { max: 1 });
const server = start(sql);
try {
  const schema = await Bun.file(import.meta.dir + "/schema.sql").text();
  await sql.unsafe(schema.replace("CREATE TABLE", "CREATE TEMP TABLE"));
  const browser = await launch();
  try {
    for (const width of WIDTHS) for (const theme of THEMES) {
      const page = await browser.newPage(), errors = [];
      page.on("requestfailed", request => errors.push(request.url()));
      page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
      await page.setViewport({ width, height: 820 });
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
      await page.goto(server.url.href, { waitUntil: "networkidle0" });
      assert.deepEqual(errors, []);
      if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/cloud-${width}-${theme}.png` });
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
      assert.match(await page.$$eval("main a", links => links.at(-1).href), /github\.com\/puroman\/reslope\/blob\/main\/SELFHOST\.md$/);
      await page.type("input", "Cloud@example.com");
      await Promise.all([page.waitForNavigation(), page.click("button")]);
      assert.match(await page.$eval("[role=status]", el => el.textContent), /on the list/);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  const submit = () => fetch(new URL("/waitlist", server.url), {method:"POST", body:"email=test@example.org"});
  assert.equal((await fetch(new URL("/waitlist", server.url), {method:"POST", body:"email=bad"})).status, 400);
  const rows = await sql`SELECT email FROM cloud_waitlist`;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, "cloud@example.com");
  await sql`ALTER TABLE pg_temp.cloud_waitlist ADD CHECK (email = 'cloud@example.com')`;
  assert.equal((await submit()).status, 503);
} finally {
  server.stop(true);
  await sql.close();
}
