import { randomUUID } from "node:crypto";
import { afterEach, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createSite, replaceSiteContent } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { hashPasscode, hashToken } from "@/lib/share";
import type { ShareMode } from "@/lib/rbac";
import type { SharePolicy } from "@/lib/types";
import type { CommentScope, CreateCommentInput } from "@reslope/contracts/discussions/contracts";
import { createComment, replyComment } from "@/lib/comments/service";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { testAudit } from "../helpers";

export const origin = "https://review.example";
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetRateLimitForTests();
  await closeDbForTests();
});

export type Visitor = { cookie?: string; token?: string };
export function visit({ cookie, token }: Visitor = {}, query = "", body?: unknown) {
  const headers = new Headers({ origin });
  if (cookie !== undefined) headers.set("cookie", cookie);
  if (token) headers.set("x-artifact-share", token);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(origin + "/api/comments" + query, {
    headers, method: body === undefined ? "GET" : "POST", body: JSON.stringify(body),
  });
}

export async function account(displayName?: string) {
  const key = randomUUID();
  const user = await upsertUser({ authProvider: "review", providerSubject: key, displayName,
    email: key + "@example.org", emailVerified: true });
  const { session, cookie } = await mintSession(new Request(origin), user.id);
  return { id: user.id, user, session, cookie: cookie.split(";")[0] };
}

export const prose = (body: string) => ({ body, clientRequestId: randomUUID() });
export function draft(scope: CommentScope, body = "Check the scale"): CreateCommentInput {
  return { ...prose(body), scope, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } };
}

export async function board(visibility: "public" | "private" = "public") {
  const author = await account(), reader = await account("River");
  const { site } = await createSite({ mode: "paste", html: "<h1>Atlas</h1><p>North shore</p>" }, { ownerId: author.id });
  await rbacQuery("UPDATE sites SET visibility=$1 WHERE id=$2", [visibility, site.id]);
  site.visibility = visibility;
  const { slug, currentVersionId: versionId } = site;
  const main: CommentScope = { siteId: site.id, versionId, entry: { kind: "main" } };
  const params = { params: Promise.resolve({ slug }) };
  async function link(mode: ShareMode = "comment", policy: SharePolicy = "public", pinned: string | null = null) {
    const token = randomUUID(), id = "shr_" + randomUUID();
    const share = await createShare({ siteId: site.id, mode, policy, id, createdBy: author.id, token, tokenHash: hashToken(token),
      versionId: pinned, expiresAt: null, createdAnonId: null, label: null, passcodeHash: policy === "passcode" ? hashPasscode("fjord") : null });
    const scope: CommentScope = { ...main, versionId: pinned ?? versionId, entry: { kind: "share", shareId: id } };
    return { id, token, share, scope, as: (who: Visitor) => ({ ...who, token }) };
  }
  async function publish() {
    const result = await replaceSiteContent(slug, { mode: "paste", html: "<h1>South shore</h1>" }, testAudit());
    if (!result || "conflict" in result) throw Error("Expected a second version");
    return { ...main, versionId: result.version.id };
  }
  async function start(who: Visitor = author, scope = main, body?: string) {
    const { detail } = await createComment(visit(who), slug, draft(scope, body));
    return { thread: detail.thread.id, root: detail.messages.items[0].id, detail };
  }
  const answer = (thread: string, who: Visitor = reader, body = "Add a legend") =>
    replyComment(visit(who), slug, thread, prose(body));
  return { author, reader, site, main, slug, params, versionId, link, publish, start, answer };
}
