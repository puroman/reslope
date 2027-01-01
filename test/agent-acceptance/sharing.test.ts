import { expect, it } from "vitest";
import { member, origin } from "../remote-mcp/session";

async function publish() {
  const owner = await member("author");
  const { slug } = await owner.ok("publish", { title: "Tide tables", html: "<h1>Spring tides</h1>", share: false });
  return { owner, slug: slug as string };
}

it("protects the main link with a passcode, reads through it and replaces it", async () => {
  const { owner, slug } = await publish();
  const reader = await member("reader");
  const before = await owner.ok("get_main_sharing", { slug });
  expect(before).toMatchObject({ policy: { audience: "private" }, passcode: null });
  await owner.refused("set_main_sharing", { slug, action: "custom", audience: "passcode" });
  const saved = await owner.ok("set_main_sharing", { slug, action: "custom", audience: "passcode", comments: false, expected_revision: before.revision });
  expect((await owner.ok("get_main_sharing", { slug })).passcode).toBe(saved.passcode);

  await reader.refused("get_main_sharing", { slug });
  await reader.refused("read", { slug });
  await reader.refused("unlock", { slug, passcode: "wrong-one" });
  const { unlock_proof } = await reader.ok("unlock", { slug: `${origin}/s/${slug}`, passcode: saved.passcode });
  expect((await reader.ok("read", { slug, unlock_proof })).text).toContain("Spring tides");
  await reader.refused("read", { slug });
  await reader.refused("edit", { slug, path: "index.html", content: "x", expected_version: "v", unlock_proof });

  const reset = await owner.ok("set_main_sharing", { slug, action: "reset-passcode" });
  expect(reset.passcode).not.toBe(saved.passcode);
  await reader.refused("read", { slug, unlock_proof });
});

it("never takes a browser session as the proof of a passcode", async () => {
  const { owner, slug } = await publish();
  const reader = await member("reader");
  const unlock_proof = owner.headers.cookie;
  expect((await reader.invoke("read", { slug, unlock_proof })).isError).toBe(true);
});

it("changes a separate link, its guests and its passcode, and opens it from its address", async () => {
  const { owner, slug } = await publish();
  const reader = await member("reader");
  const { share, token } = await owner.ok("share", { slug, policy: "people" });
  const link = { slug, share_id: share.id }, url = `${origin}/v/${token}`;
  expect(await reader.ok("open_share", { share_link: url })).toEqual({ kind: "forbidden" });
  await reader.refused("share_invite", { ...link, email: "reader@example.test" });
  expect(await owner.ok("share_invite", { ...link, email: "reader@example.test" })).toMatchObject({ status: "linked", grant: { userId: reader.userId } });
  expect(await reader.ok("open_share", { share_link: url })).toMatchObject({ kind: "read", slug, mode: "view" });
  expect((await reader.ok("read", { slug, share_token: token })).text).toContain("Spring tides");
  expect((await owner.ok("share_uninvite", { ...link, user_id: reader.userId })).grants).toEqual([]);
  expect(await reader.ok("open_share", { share_link: token })).toEqual({ kind: "forbidden" });

  await reader.refused("update_share", { ...link, policy: "public" });
  const changed = await owner.ok("update_share", { ...link, policy: "passcode", label: "Harbour office", expires_in_days: 7 });
  expect(changed.share).toMatchObject({ policy: "passcode", label: "Harbour office", expiresAt: expect.any(Number) });
  expect(await reader.ok("open_share", { share_link: url })).toEqual({ kind: "passcode" });
  await reader.refused("read", { slug, share_token: token });
  const { unlock_proof } = await reader.ok("unlock", { share_link: url, passcode: changed.passcode });
  expect(await reader.ok("open_share", { share_link: url, unlock_proof })).toMatchObject({ kind: "read", slug });
  expect((await reader.ok("read", { slug, share_token: token, unlock_proof })).text).toContain("Spring tides");
  await reader.refused("open_share", { share_link: "https://elsewhere.example.test/v/" + token });
});

it("invites someone to a private app, who joins and leaves, and revokes another invitation", async () => {
  const { owner, slug } = await publish();
  const guest = await member("reader"), other = await member("other");
  await guest.refused("read", { slug });
  const invitation = await owner.ok("app_invite", { slug, email: "reader@example.test" });
  const invited = { share_link: `${origin}/v/${invitation.token}` };
  const offer = await guest.ok("open_share", invited);
  expect(offer).toMatchObject({ kind: "invitation", accountId: guest.userId, joined: false });
  await other.refused("app_join", { ...invited, account_id: other.userId });
  await guest.refused("app_join", { ...invited, account_id: other.userId });
  expect(await guest.ok("app_join", { ...invited, account_id: offer.accountId })).toEqual({ slug });
  await guest.ok("read", { slug });
  const listed = await owner.ok("get_main_sharing", { slug, include_app_invitations: true });
  expect(listed.appInvitations).toEqual([{ id: invitation.id, email: "reader@example.test", joined: true }]);
  await guest.ok("app_end", { slug, account_id: guest.userId });
  await guest.refused("read", { slug });

  const second = await owner.ok("app_invite", { slug, email: "other@example.test" });
  await guest.refused("app_end", { slug, invite_id: second.id });
  await owner.ok("app_end", { slug, invite_id: second.id });
  expect(await other.ok("open_share", { share_link: second.token })).toEqual({ kind: "gone" });
});

it("chooses who may comment and lists who visited", async () => {
  const { owner, slug } = await publish();
  const reader = await member("reader");
  await owner.ok("set_main_sharing", { slug, action: "custom", audience: "login", comments: true });
  expect(await owner.ok("set_comment_settings", { slug, main_policy: "members" })).toMatchObject({ mainPolicy: "members" });
  expect(await owner.ok("get_comment_settings", { slug })).toMatchObject({ mainPolicy: "members" });
  await reader.refused("set_comment_settings", { slug, main_policy: "login" });

  const { token, share } = await owner.ok("share", { slug, policy: "login" });
  await reader.ok("open_share", { share_link: token });
  await expect.poll(async () => (await owner.ok("views", { slug, limit: 5 })).views).toContainEqual(expect.objectContaining({ shareId: share.id, userId: reader.userId }));
  expect((await owner.ok("views", { slug })).summary).toMatchObject({ opens: 1, uniqueViewers: 1 });
  await reader.refused("views", { slug });
});

it("stops all sharing at once", async () => {
  const { owner, slug } = await publish();
  const reader = await member("reader");
  const { token } = await owner.ok("share", { slug, policy: "login" });
  await owner.ok("set_main_sharing", { slug, action: "custom", audience: "login", comments: false });
  await reader.ok("read", { slug });
  await reader.refused("set_main_sharing", { slug, action: "stop" });
  await owner.ok("set_main_sharing", { slug, action: "stop" });
  await reader.refused("read", { slug });
  expect(await reader.ok("open_share", { share_link: token })).toEqual({ kind: "gone" });
});
