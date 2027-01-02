import { z } from "zod";
import { instanceLabel } from "@/lib/agent-guide";
import { ApplicationResponseError } from "@/lib/application/api-dispatch";
import { READ_SCOPE, TOKEN_SCOPES } from "@/lib/delegation/token-scopes";
import { BadRequestError } from "@/lib/errors";
import type { callApi, Operation } from "./api";
import { OtherServerError } from "./artifact-address";

type Api = (op: Operation, args?: Parameters<typeof callApi>[2]) => ReturnType<typeof callApi>;
const scopes = z.array(z.enum([...TOKEN_SCOPES, READ_SCOPE])).max(5).optional();

export const startFields = {
  name: z.string().max(60).optional().describe("What the program calls itself, in one line. It becomes the name of the token."),
  scopes: scopes.describe('Extra powers for 30 days, or only ["read"] for a token that can only read. Omit for an ordinary token.'),
};
export const pollFields = { device_code: z.string().min(1).max(200).describe("The device_code from sign_in_start.") };
export const approveFields = {
  user_code: z.string().min(1).max(40).describe("The eight-letter code that the program shows."),
  scopes: scopes.describe("Exactly the scopes of the review, [] if it lists none. Omit it first: the answer is then the review, and nothing is approved."),
};
export const reviewFields = { url: z.string().min(1).max(20_000).describe("The complete /oauth/authorize address on this server that the app opened.") };
export const decideFields = {
  request_id: z.string().min(1).max(200).describe("The requestId from app_review."),
  decision: z.enum(["allow", "decline"]),
};

/** Without `scopes` a token approves nothing, and the refusal says what was asked for. */
export async function approveSignIn(api: Api, body: { user_code: string; scopes?: string[] }) {
  try {
    await api("sign_in_approve", { body });
    return { approved: true };
  } catch (error) {
    if (!(error instanceof ApplicationResponseError) || error.data.code !== "confirm_scopes" || body.scopes) throw error;
    const { name, scopes, expiresAt } = error.data as { name?: string | null; scopes?: string[]; expiresAt?: number | null };
    return { approved: false, review: { name, scopes, expiresAt } };
  }
}

export function reviewApp(api: Api, base: string, address: string) {
  const url = URL.parse(address), home = new URL(base);
  if (!url) throw new BadRequestError("Pass the complete address that the app opened.");
  if (url.origin !== home.origin) throw new OtherServerError(`This address is on ${url.host || "another server"}, but this connection is ${instanceLabel(base)}. Nothing was read or changed.`);
  if (url.pathname !== home.pathname.replace(/\/$/, "") + "/oauth/authorize") throw new BadRequestError("This address does not ask to connect an app. Pass the one with /oauth/authorize.");
  const query: Record<string, string[]> = {};
  for (const name of new Set(url.searchParams.keys())) query[name] = url.searchParams.getAll(name);
  return api("app_review", { query });
}

export const decideApp = (api: Api, request: string, decision: "allow" | "decline") =>
  api("app_decide", { body: { request, decision } });
