// The HTTP side of Sites: one address for each operation of the list, and the rule that an agent token reaches nothing else.
import { GRANT_PREFIX, MANAGER_PREFIX, siteOperations, type SiteOperation } from "@reslope/contracts/site-operations";
import { errorResponse, privateJson, readRequestBytes } from "@/lib/api-http";
import { bearer } from "@/lib/sign-in/credentials";
import { SiteError } from "@/lib/hosted-sites/errors";
import { perform } from "./perform";

const MIB = 1024 * 1024;
/** The CLI names itself, for the log alone. It changes no right. */
const CLI = "x-reslope-interface";

async function fields(request: Request, operation: SiteOperation) {
  if (operation.method === "GET") return Object.fromEntries(new URL(request.url).searchParams);
  const bytes = await readRequestBytes(request, operation.file || operation.folder ? 48 * MIB : 2 * MIB);
  if (!bytes.byteLength) return {};
  let body: unknown;
  try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw new SiteError(400, "invalid_input", "Send the fields as a JSON object."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new SiteError(400, "invalid_input", "Send the fields as a JSON object.");
  return body as Record<string, unknown>;
}

export async function answerOperation(operation: SiteOperation, request: Request, path: Record<string, string>): Promise<Response> {
  try {
    const given = await fields(request, operation);
    for (const name of Object.keys(path)) if (name in given && given[name] !== path[name]) throw new SiteError(400, "invalid_input", `${name} in the address and in the body differ.`);
    return privateJson(await perform(operation.name, request, { ...given, ...path }, request.headers.get(CLI) === "cli" ? "cli" : "http"));
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", "private, no-store");
    return response;
  }
}

/** A token of an agent or the management credential. Such a request never counts as a session, whatever cookie it carries as well. */
export const presentsAgentToken = (request: Request) => [GRANT_PREFIX, MANAGER_PREFIX].some(prefix => bearer(request.headers.get("authorization"), prefix));
const open = [...new Set<string>([...siteOperations.map(({ path }) => path), "/mcp", "/api/v1/instance", "/healthz", "/readyz"])]
  .map(path => new RegExp("^" + path.replace(/[.]/g, "\\.").replace(/\{\w+\}/g, "[^/]+") + "$"));

/** Before every other handler: older addresses do not know these tokens, and must not take them for a visitor or for a cookie. */
export function restrictAgentToken(request: Request, path: string): Response | null {
  if (!presentsAgentToken(request) || open.some(address => address.test(path))) return null;
  return errorResponse(new SiteError(403, "agent_token_restricted", "An agent token opens only the operations of Sites. See GET /for-agents.md or `reslope sites --help`."));
}
