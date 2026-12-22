import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { getUserByVerifiedEmail, setUserDisabled, upsertUser } from "@/lib/db-accounts";
import { browserAccounts } from "./fixtures/browser-account";

browserAccounts();

function addressBook() {
  const email = randomUUID() + "@mail.example";
  const profile = { email, authProvider: "oidc", emailVerified: true };
  const returning = {
    ...profile, providerSubject: randomUUID(), migrateVerifiedEmail: true, displayName: "New byline",
  };
  return {
    returning,
    register: (overrides: Partial<typeof profile> = {}) =>
      upsertUser({ ...profile, providerSubject: randomUUID(), ...overrides }),
    lookup: () => getUserByVerifiedEmail(email.toUpperCase()),
  };
}

it.each([
  { reason: "incoming address lacks verification", incoming: { emailVerified: false } },
  { reason: "stored address lacks verification", stored: { emailVerified: false } },
  { reason: "providers differ", stored: { authProvider: "directory" } },
  { reason: "migration is disabled", incoming: { migrateVerifiedEmail: false } },
])("gives the new subject a separate account when $reason", async ({ stored, incoming }) => {
  const { register, returning } = addressBook();
  const existing = await register(stored);
  const result = await upsertUser({ ...returning, ...incoming });
  expect(result.created).toBe(true);
  expect(result.id).not.toBe(existing.id);
});

it("updates a returning reader's profile across a change of subject and email casing", async () => {
  const { register, returning } = addressBook();
  const reader = await register({ email: returning.email.toUpperCase() });
  expect(await upsertUser(returning)).toMatchObject({
    id: reader.id, created: false, displayName: returning.displayName, providerSubject: returning.providerSubject,
  });
});

it("restores membership for an older record while keeping its suspension", async () => {
  const { register, returning } = addressBook();
  const { id } = await register();
  const when = Date.now();
  await setUserDisabled(id, when, "Paused by administrator");
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [id]);
  await rbacQuery("UPDATE users SET tenant_id=NULL WHERE id=$1", [id]);
  expect(await upsertUser(returning)).toMatchObject({
    id, tenantId: "init", disabledAt: when, disabledReason: "Paused by administrator",
  });
  expect(await rbacQuery("SELECT tenant_id FROM tenant_members WHERE user_id=$1", [id])).toEqual([{ tenant_id: "init" }]);
});

async function sharedAddress(firstIsOlder = false) {
  const { register, lookup, returning } = addressBook();
  const first = await register();
  const second = await register({ email: returning.email.toUpperCase() });
  const [older, newer] = firstIsOlder ? [first, second] : [second, first];
  await rbacQuery("UPDATE users SET created_at=$1 WHERE id=$2", [newer.createdAt - 1000, older.id]);
  return { older, returning, lookup };
}

it("finds the earliest verified owner even if that record was inserted last", async () => {
  const { lookup, older } = await sharedAddress();
  expect((await lookup())?.id).toBe(older.id);
});

it.each([true, false])("logs one migration to the earliest match (inserted first = %s)", async firstIsOlder => {
  const { older, returning, lookup } = await sharedAddress(firstIsOlder);
  const audit = vi.spyOn(console, "info").mockImplementation(() => {});
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const changed = await upsertUser(returning);
  expect(changed).toMatchObject({ id: older.id, providerSubject: returning.providerSubject });
  expect((await lookup())?.id).toBe(older.id);
  expect((await upsertUser(returning)).id).toBe(older.id);
  expect(audit).toHaveBeenCalledExactlyOnceWith("[oidc-account-migration]", expect.any(String));
  const message = audit.mock.calls[0][1] as string;
  expect(message).not.toContain("\n");
  expect(JSON.parse(message)).toMatchObject({
    oldSubject: older.providerSubject, newSubject: returning.providerSubject, userId: older.id,
  });
  expect(warning).toHaveBeenCalledTimes(1);
  expect(warning.mock.calls[0][1]).toBe(message);
});
