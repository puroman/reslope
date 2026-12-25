import { afterEach, describe, expect, it } from "vitest";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { siteAuthorName } from "@/lib/site-author";

afterEach(closeDbForTests);

function account() {
  return { authProvider: "oidc", providerSubject: createId("subject") };
}

async function creditedAuthor() {
  const input = { ...account(), email: "private@example.test", displayName: "fallback" };
  const owner = await upsertUser({ ...input, publicDisplayName: " Ada " });
  const credit = () => siteAuthorName({ ownerId: owner.id });
  expect(await credit()).toBe("Ada");
  return { input, credit };
}

describe("What a reader learns about the author", () => {
  it("marks an ownerless publication as anonymous", async () => {
    expect(await siteAuthorName({ ownerId: null })).toBeNull();
  });

  it("omits the credit if the account cannot be found", async () => {
    expect(await siteAuthorName({ ownerId: "missing" })).toBeUndefined();
  });

  it.each(["owner@example.test", "private-login", "Old Name"])("never uses the legacy display name %j", async displayName => {
    const owner = await upsertUser({ ...account(), displayName });
    expect(await siteAuthorName({ ownerId: owner.id })).toBeUndefined();
  });

  it("keeps a saved credit when an update omits the public name field", async () => {
    const { input, credit } = await creditedAuthor();
    await upsertUser(input);
    expect(await credit()).toBe("Ada");
  });

  it.each([
    { label: "withdrawn name", value: null },
    { label: "empty name", value: "" },
    { label: "account email", value: "private@example.test" },
    { label: "different email", value: "other@example.test" },
  ])("clears an existing credit on receiving a $label", async ({ value }) => {
    const { input, credit } = await creditedAuthor();
    await upsertUser({ ...input, publicDisplayName: value });
    expect(await credit()).toBeUndefined();
  });

  it("saves no address as the name for colleagues either", async () => {
    const input = { ...account(), email: "private@example.test" };
    for (const displayName of ["login@mail.example.com", input.email, input.providerSubject, " "])
      expect((await upsertUser({ ...input, displayName })).displayName).toBeNull();
    expect((await upsertUser({ ...input, displayName: "ada.login" })).displayName).toBe("ada.login");
  });

  it("does not publish a provider subject as the author's name", async () => {
    const { input, credit } = await creditedAuthor();
    await upsertUser({ ...input, publicDisplayName: input.providerSubject });
    expect(await credit()).toBeUndefined();
  });

  it("compares a name with the stored email field without regard to case", async () => {
    const owner = await upsertUser({ ...account(), email: "Mailbox", publicDisplayName: "MAILBOX" });
    expect(await siteAuthorName({ ownerId: owner.id })).toBeUndefined();
  });

  it("successive account updates cannot restore a withdrawn credit from fallback fields", async () => {
    const { input, credit } = await creditedAuthor();
    for (const publicDisplayName of [null, "", input.email, input.providerSubject]) {
      await upsertUser({ ...input, publicDisplayName });
      expect(await credit()).toBeUndefined();
    }
    expect(await siteAuthorName({ ownerId: "missing" })).toBeUndefined();
  });
});
