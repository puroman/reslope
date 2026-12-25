import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listGrants } from "./fixtures/stored";
import { DELETE as clearOfficial, PUT as setOfficial } from "@/lib/application/official";
import { DELETE as uninvite, POST as invite } from "@/lib/application/share-grants";
import { DELETE as revoke, PATCH as change } from "@/lib/application/share-item";
import { POST as create } from "@/lib/application/shares";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getShare } from "@/lib/db-shares";
import { getSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { resolveShareAccess } from "@/lib/share";
import { passcodeProofExpiry, revealMainPasscode } from "@/lib/sharing/passcodes";
import { createSite } from "@/lib/sites";

const origin = "https://hub.example";
beforeEach(() => vi.stubEnv("RESLOPE_PUBLIC_URL", origin));
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});

type Account = Awaited<ReturnType<typeof account>>;
async function account(email = createId("mail") + "@work.example") {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email, emailVerified: true });
  return { id: user.id, email, cookie: (await mintSession(new Request(origin), user.id)).cookie.split(";")[0] };
}
const send = (by: Account, method: string, body?: unknown, query = "") => new Request(`${origin}/api${query}`, {
  method, headers: { origin, cookie: by.cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
});
async function fixture(owner?: Account) {
  const by = owner ?? await account();
  const { site } = await createSite({ mode: "paste", html: "<h1>Plan</h1>" }, { ownerId: by.id });
  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  const context = { params: Promise.resolve({ slug: site.slug }) };
  const link = async (body: object) => {
    const minted = await (await create(send(by, "POST", body), context)).json();
    return { id: minted.share.id as string, token: minted.token as string, context: { params: Promise.resolve({ slug: site.slug, shareId: minted.share.id as string }) } };
  };
  return { owner: by, site: (await getSite(site.id))!, context, link };
}
const opens = async (by: Account, token: string) => (await resolveShareAccess(send(by, "GET"), token)).ok;

it.each(["email", "account"])("ends a person's access when they are removed by %s, however they were invited", async key => {
  const { owner, link } = await fixture(), share = await link({ policy: "people" });
  const address = createId("late") + "@work.example";
  await invite(send(owner, "POST", { email: address }), share.context);
  const person = await account(address);
  await invite(send(owner, "POST", { email: address.toUpperCase() }), share.context);
  expect(await opens(person, share.token)).toBe(true);
  const query = key === "email" ? `?email=${encodeURIComponent(address)}` : `?userId=${person.id}`;
  const removed = await uninvite(send(owner, "DELETE", undefined, query), share.context);
  expect(await removed.json()).toEqual({ ok: true, grants: [] });
  expect(await opens(person, share.token)).toBe(false);
  expect(await listGrants(share.id)).toEqual([]);
});

it("keeps a person who is on a link by address and by account when its people are saved", async () => {
  const { owner, link } = await fixture(), share = await link({ policy: "people" });
  const address = createId("late") + "@work.example", other = createId("other") + "@work.example";
  await invite(send(owner, "POST", { email: address }), share.context);
  const person = await account(address);
  await invite(send(owner, "POST", { userId: person.id }), share.context);
  const before = await listGrants(share.id);
  expect(before).toHaveLength(2);
  const save = async (grants: object[]) => expect((await change(send(owner, "PATCH", { grants }), share.context)).status).toBe(200);
  await save([{ email: address }, { userId: person.id }, { email: other }]);
  const after = await listGrants(share.id);
  expect(after).toHaveLength(3);
  expect(after).toEqual(expect.arrayContaining(before));
  // Their account still opens the link when its address is another one.
  await rbacQuery("UPDATE users SET email=$1 WHERE id=$2", [createId("new") + "@work.example", person.id]);
  expect(await opens(person, share.token)).toBe(true);
  await save([{ email: other }]);
  expect(await listGrants(share.id)).toHaveLength(1);
  expect(await opens(person, share.token)).toBe(false);
});

it("does not widen a link that is open to more than named people once its owner is a guest", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example,partner.example");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const { owner, link } = await fixture(await account(createId("mail") + "@partner.example"));
  const share = await link({ policy: "public", mode: "comment", expiresInDays: 7 });
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  const before = await getShare(share.id);
  const patch = async (body: object) => (await change(send(owner, "PATCH", body), share.context)).status;
  expect(await patch({ mode: "edit" })).toBe(403);
  expect(await patch({ expiresInDays: 90 })).toBe(403);
  expect(await patch({ expiresInDays: null })).toBe(403);
  expect(await getShare(share.id)).toEqual(before);
  expect(await patch({ label: "Renamed" })).toBe(200);
  expect(await patch({ mode: "view" })).toBe(200);
  expect(await patch({ policy: "people", mode: "edit", expiresInDays: 90 })).toBe(200);
  expect((await revoke(send(owner, "DELETE"), share.context)).status).toBe(200);
});

it("answers a stranger's link and official-version changes like a missing artifact", async () => {
  const { site, context, link } = await fixture(), share = await link({ policy: "people" }), stranger = await account();
  const attempts = () => Promise.all([
    change(send(stranger, "PATCH", { policy: "public" }), share.context),
    revoke(send(stranger, "DELETE"), share.context),
    invite(send(stranger, "POST", { userId: stranger.id }), share.context),
    uninvite(send(stranger, "DELETE", undefined, `?userId=${stranger.id}`), share.context),
    setOfficial(send(stranger, "PUT", { versionId: site.currentVersionId }), context),
    clearOfficial(send(stranger, "DELETE", {}), context),
  ]);
  for (const response of await attempts()) {
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "site not found" });
  }
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [site.id]);
  expect((await attempts()).map(response => response.status)).toEqual([403, 403, 403, 403, 403, 403]);
});

it("still reads main-link codes and passcode cookies stored before this module", async () => {
  const until = 1_800_000_000_000, now = until - 60_000, stored: Record<string, object> = {
    main_passcode_secret: { secret: "07".repeat(32) },
    main_link_passcodes: { id: "mcode_kept", ciphertext: "CQkJCQkJCQkJCQkJzpkgCPpCBk059r1IrbY5bmyyyabvqA", passcode_hash: "unused" },
  };
  const q = async (sql: string) => [{ ...stored[/FROM (\w+)/.exec(sql)![1]] }];
  expect(await revealMainPasscode(q, "site_kept")).toBe("K7M2QX");
  await expect(revealMainPasscode(q, "site_other")).rejects.toThrow();
  for (const [subject, digest] of [
    ["main-passcode-cookie-v1|site_kept|mcode_kept", "aT9zGfx79Z8_tGJ5MPz4SBZtYAXmahd4Qy3jBvWF4ag"],
    ["share-passcode-cookie-v1|shr_kept|hash", "MgvM_q2w-N1M_QbiEgBHq5vqItn1V5TLiz3nWAQ00mY"],
  ]) {
    expect(await passcodeProofExpiry(q, `${until}.${digest}`, subject, now)).toBe(until);
    expect(await passcodeProofExpiry(q, `${until}.${digest}`, subject, until)).toBeNull();
    expect(await passcodeProofExpiry(q, `${until + 1}.${digest}`, subject, now)).toBeNull();
    expect(await passcodeProofExpiry(q, `${until}.${digest}`, `${subject}x`, now)).toBeNull();
  }
});
