import { errorResponse, json, readBodyWithinUploadLimit } from "@/lib/api-http";
import { sha256hex } from "@/lib/crypto";
import * as accounts from "@/lib/db-accounts";
import { createPublishTokenSecret } from "@/lib/publish-token";
import { checkRateLimit } from "@/lib/ratelimit";
import { personalTokens } from "@/lib/sign-in/accounts";
import { browserAccount } from "./boundary";

const create = personalTokens(accounts, createPublishTokenSecret, sha256hex, () => Date.now());

export async function GET(request: Request) {
  try {
    const rows = await accounts.listPublishTokens(await browserAccount(request));
    const tokens = rows.map(({ name, createdAt, lastUsedAt, id }) => ({ id, name, createdAt, lastUsedAt }));
    return json({ tokens });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    checkRateLimit(request);
    const owner = await browserAccount(request, true);
    const input = await readBodyWithinUploadLimit(request, 4096);
    const result = await create(owner, (await input.json())?.name);
    if (result.error) return json(result, 400);
    const reply = json(result, 201);
    reply.headers.set("cache-control", "no-store");
    return reply;
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request, route: { params: Promise<{ id: string }> }) {
  try {
    const owner = await browserAccount(request, true);
    const removed = await accounts.revokePublishToken((await route.params).id, owner);
    return removed ? json({ ok: true }) : json({ error: "No active token with this id" }, 404);
  } catch (error) { return errorResponse(error); }
}
