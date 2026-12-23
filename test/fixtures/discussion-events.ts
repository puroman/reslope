import { randomUUID } from "node:crypto";
import { afterEach, vi } from "vitest";
import type { CommentScope, CreateCommentInput } from "@reslope/contracts/discussions/contracts";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createComment } from "@/lib/comments/service";
import { mintSession } from "@/lib/session";
import { hashToken } from "@/lib/share";
import { createSite } from "@/lib/sites";
import { updateSiteVisibility } from "./stored";

afterEach(async () => {
  vi.restoreAllMocks();
  await closeDbForTests();
});

const host = "https://notes.example";
export async function reviewer() {
  const id = randomUUID();
  const user = await upsertUser({ providerSubject: id, authProvider: "notes", email: id + "@example.org", emailVerified: true });
  const { cookie, session } = await mintSession(new Request(host), user.id);
  function request({ token, query, body }: { token?: string; query?: string; body?: object } = {}) {
    const headers = new Headers({ cookie: cookie.split(";")[0], origin: host });
    if (token) headers.set("x-artifact-share", token);
    if (body) headers.set("content-type", "application/json");
    return new Request(host + "/api/comments?" + (query ?? ""), { method: body ? "POST" : "GET", headers, body: JSON.stringify(body) });
  }
  return { request, id: user.id, session };
}

export async function review(privateSite = false, html = "<h2>City lights</h2><form><input value='hidden-credit'></form>") {
  const editor = await reviewer(), guest = await reviewer();
  const { site } = await createSite({ mode: "paste", html }, { ownerId: editor.id });
  const { slug, currentVersionId: versionId } = site;
  if (privateSite) {
    site.visibility = "private";
    await updateSiteVisibility(site.id, "private");
  }
  const main: CommentScope = { entry: { kind: "main" }, siteId: site.id, versionId };
  const target = { params: Promise.resolve({ slug }) };
  const note = (scope = main): CreateCommentInput => ({
    scope, clientRequestId: randomUUID(), body: "Check the contrast",
    anchor: { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "h2", viewport: { width: 800, height: 600 }, quote: { exact: "City lights" } },
  });
  async function invite(pinned = true) {
    const id = "shr_" + randomUUID(), token = randomUUID();
    await createShare({ id, siteId: site.id, versionId: pinned ? versionId : null, mode: "comment", tokenHash: hashToken(token), token,
      createdBy: editor.id, policy: privateSite ? "login" : "public", expiresAt: null, passcodeHash: null, createdAnonId: null, label: "Customer review" });
    return { id, token, scope: { ...main, entry: { kind: "share" as const, shareId: id } } };
  }
  const start = async (scope = main, who = editor, token?: string) =>
    (await createComment(who.request({ token }), slug, note(scope))).detail.thread.id;
  const startDocument = async (scope = main, who = editor) =>
    (await createComment(who.request(), slug, {
      ...note(scope), anchor: { kind: "document", filePath: "index.html", schemaVersion: 1 },
    })).detail.thread.id;
  return { editor, guest, site, versionId, slug, main, target, note, invite, start, startDocument };
}
