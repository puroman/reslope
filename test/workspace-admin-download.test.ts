import { expect, it } from "vitest";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";
import { rbacQuery } from "@/lib/db";
import { home, member, separateAccounts } from "./fixtures/agent-account";
import { administers, library, send, token } from "./fixtures/scoped-tokens";

separateAccounts();
const why = managementReasonHeaders("Ada left the company");

it.each(["download", "export"])("lets an administrator of the workspace use /%s from the browser with a reason, and records it", async address => {
  const [ada, ben, eve] = [await member(), await member(), await member()], mine = await library(ben.headers), away = await library(ben.headers);
  await administers(ada);
  await rbacQuery("INSERT INTO tenants (id, name) VALUES ('studio', 'Studio') ON CONFLICT DO NOTHING");
  await rbacQuery("UPDATE sites SET tenant_id='studio' WHERE slug=$1", [away.slug]);
  const get = async (slug: string, headers: Record<string, string>) => (await send("GET", `/api/v1/artifacts/${slug}/${address}`, headers)).status;
  const browser = { ...ada.headers, origin: home };
  expect(await get(mine.slug, { ...browser, ...why })).toBe(200);
  const recorded = () => rbacQuery("SELECT a.actor_id, a.reason FROM rbac_audit a JOIN sites s ON s.id=a.target_id WHERE a.action='site.source.export' ORDER BY a.created_at");
  expect(await recorded()).toEqual([{ actor_id: ada.id, reason: "Ada left the company" }]);
  // Without a reason, with a token, in another workspace and for somebody without the role it is an unknown address.
  expect(await get(mine.slug, browser)).toBe(404);
  expect(await get(mine.slug, { ...(await token(ada, "artifacts")).headers, ...why })).toBe(404);
  expect(await get(away.slug, { ...browser, ...why })).toBe(404);
  expect(await get(mine.slug, { ...eve.headers, ...why })).toBe(404);
  expect(await recorded()).toHaveLength(1);
});
