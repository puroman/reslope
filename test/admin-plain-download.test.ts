import { expect, it } from "vitest";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";
import { rbacQuery } from "@/lib/db";
import { home, member, separateAccounts } from "./fixtures/agent-account";
import { library, made, send, serverAdmins } from "./fixtures/scoped-tokens";

separateAccounts();

it.each(["download", "export", "export?manifest=1"])("records /%s by a server administrator who can read the artifact only as one", async address => {
  const [ada, ben] = [await member(), await member()], { slug } = await library(ben.headers), browser = { ...ada.headers, origin: home };
  serverAdmins(ada);
  const get = async (headers: Record<string, string>) => (await send("GET", `/api/v1/artifacts/${slug}/${address}`, headers)).status;
  // Two entries can have the same time, so they are sorted by their reason.
  const log = () => rbacQuery("SELECT l.actor_user_id, l.action, l.reason FROM admin_log l JOIN sites s ON s.id=l.target_id WHERE s.slug=$1 ORDER BY l.reason", [slug]);
  const entry = (reason: string) => ({ actor_user_id: ada.id, action: "site.download", reason });
  expect(await get(browser)).toBe(200);
  expect(await log()).toEqual([entry("private")]);
  // Its owner sees that somebody did, but not who.
  const { entries } = await made("GET", `/api/v1/artifacts/${slug}/admin-activity`, ben.headers);
  expect(entries).toMatchObject([{ action: "site.download" }]);
  expect(JSON.stringify(entries)).not.toContain(ada.id);
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [slug]);
  expect(await get(browser)).toBe(200);
  expect(await log()).toEqual([entry("private"), entry("taken down")]);
  await rbacQuery("UPDATE sites SET taken_down_at=NULL WHERE slug=$1", [slug]);
  // A reason goes into both records, and the owner's own download into none.
  expect(await get({ ...browser, ...managementReasonHeaders("Ben asked") })).toBe(200);
  expect(await get(ben.headers)).toBe(200);
  expect(await log()).toEqual([entry("Ben asked"), entry("private"), entry("taken down")]);
  expect(await rbacQuery("SELECT a.reason FROM rbac_audit a JOIN sites s ON s.id=a.target_id WHERE s.slug=$1 AND a.action='site.source.export'", [slug])).toEqual([{ reason: "Ben asked" }]);
  // Anybody signed in may read this one, so it is no act of an administrator.
  await made("PUT", `/api/v1/artifacts/${slug}/sharing`, ben.headers, { visibility: "team" });
  expect(await get(browser)).toBe(200);
  expect(await log()).toHaveLength(3);
});

it("records a copy that a server administrator makes only as one", async () => {
  const [ada, ben] = [await member(), await member()], { slug } = await library(ben.headers);
  serverAdmins(ada);
  const copy = async (headers: Record<string, string>) => (await send("POST", `/api/v1/artifacts/${slug}/fork`, { ...headers, origin: home }, {})).status;
  const log = () => rbacQuery("SELECT l.actor_user_id, l.action, l.reason FROM admin_log l JOIN sites s ON s.id=l.target_id WHERE s.slug=$1", [slug]);
  expect(await copy(ben.headers)).toBe(200);
  expect(await log()).toEqual([]);
  expect(await copy(ada.headers)).toBe(200);
  expect(await log()).toEqual([{ actor_user_id: ada.id, action: "site.download", reason: "private" }]);
});
