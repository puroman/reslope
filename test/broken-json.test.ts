import { expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { createSite } from "@/lib/sites";
import { routes } from "../apps/api/src/http/listener";
import { home, member, separateAccounts, type Member } from "./fixtures/agent-account";

separateAccounts();

const send = (as: Member, method: string, path: string, body?: string) => routes("", new AbortController().signal).request(home + "/api/v1/" + path, {
  method, body, headers: { ...as.headers, "content-type": "application/json" },
});
const broken = '{"policy":"passcode","passcode":"harbour"';

it("refuses a share request that is not a JSON object, and changes no link", async () => {
  const as = await member();
  const { site } = await createSite({ mode: "paste", html: "<title>Tides</title>" }, { ownerId: as.id });
  const path = `artifacts/${site.slug}/shares`, count = async () => (await rbacQuery("SELECT id FROM site_shares WHERE site_id=$1", [site.id])).length;
  const before = await count();
  for (const body of [broken, '"passcode"', "[]"]) expect((await send(as, "POST", path, body)).status, body).toBe(400);
  expect(await count()).toBe(before);

  // No body at all still means the default terms.
  const made = await send(as, "POST", path);
  expect(made.status).toBe(201);
  expect(await count()).toBe(before + 1);
  const { share } = await made.json();
  expect((await send(as, "PATCH", `${path}/${share.id}`, broken)).status).toBe(400);
});

it("refuses to start an upload from broken JSON, and starts one without a body", async () => {
  const as = await member();
  const open = async () => (await (await send(as, "GET", "uploads")).json()).uploads.length;
  expect((await send(as, "POST", "uploads", '{"title":"Tides"')).status).toBe(400);
  expect(await open()).toBe(0);
  expect((await send(as, "POST", "uploads")).status).toBe(201);
  expect(await open()).toBe(1);
});
