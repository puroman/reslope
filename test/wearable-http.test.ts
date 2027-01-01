import { afterEach, expect, it } from "vitest";
import { routes } from "../apps/api/src/http/listener";
import { AccessDenied, Changed, wearableClient } from "../apps/web/src/wearables/connection";
import { parseWorkouts } from "../apps/web/src/wearables/model";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { closeSiteEventsForTests } from "@/lib/site-events";
import { createSite } from "@/lib/sites";
import { isolatePostgres } from "./fixtures/isolated-postgres";

isolatePostgres();
afterEach(async () => {
  await closeSiteEventsForTests();
  await closeDbForTests();
});

const origin = "https://wearable.test";
async function account() {
  const user = await upsertUser({ authProvider: "wearable", providerSubject: createId("identity"),
    email: createId("account") + "@team.test", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, cookie: cookie.split(";")[0] };
}

it("imports through the real reader routes, isolates accounts and rejects a stale import after disconnect", async () => {
  const app = routes("", new AbortController().signal);
  const owner = await account(), member = await account();
  const { site, version } = await createSite({ mode: "paste", html: "club", capabilities: { db: { rules: [
    { path: "", read: "interact", write: "owner" }, { path: "data/users/{self}", read: "self", write: "self" },
  ] }, user: {} } }, { ownerId: owner.user.id, tenantId: owner.user.tenantId ?? undefined });
  function client({ user, cookie }: typeof owner) {
    const send = async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("origin", origin);
      headers.set("cookie", cookie);
      return app.request(origin + url, { ...init, headers });
    };
    return wearableClient({ basePath: "", siteId: site.id, slug: site.slug, account: user.id, versionId: version.id }, send as unknown as typeof fetch);
  }
  const reader = client(member);
  const activities = await parseWorkouts(new File(["sport,start,minutes\nrunning,2026-01-01T09:00:00Z,23"], "private.csv"));
  const saved = await reader.save(await reader.load(), { link: crypto.randomUUID(), activities });
  expect(await reader.load()).toEqual(saved);
  expect(await reader.save(saved, { activities, link: saved.data.link })).toEqual(saved);
  const other = client(owner);
  expect((await other.load()).data.activities).toEqual([]);
  await expect(other.save(saved, { link: null, activities: [] })).rejects.toThrow();
  const disconnected = await reader.save(saved, { link: null, activities });
  await expect(reader.save(saved, { link: saved.data.link, activities: [] })).rejects.toBeInstanceOf(Changed);
  expect(await reader.load()).toEqual(disconnected);
  await expect(client({ user: member.user, cookie: owner.cookie }).load()).rejects.toBeInstanceOf(AccessDenied);
});
