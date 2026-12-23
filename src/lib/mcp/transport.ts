import { PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { admitAgent, agentError } from "@/lib/application/agent-access";
import { withRateLimitChecked } from "@/lib/ratelimit";
import { legacyMcpToolNames } from "@reslope/contracts/mcp-tools";
import { createRemoteMcpServer } from "./server";

/** Route calls that use a pre-0.3.0 tool name to its replacement. */
function renameLegacyTools(body: unknown) {
  for (const message of Array.isArray(body) ? body : [body]) {
    const params = (message as { method?: unknown; params?: { name?: unknown } } | null)?.method === "tools/call" ? (message as { params?: { name?: unknown } }).params : undefined;
    if (params && typeof params.name === "string" && Object.hasOwn(legacyMcpToolNames, params.name)) params.name = legacyMcpToolNames[params.name];
  }
}

export async function POST(request: Request) {
  try {
    const authorize = await admitAgent(request);
    if (authorize instanceof Response) return authorize;
    const bytes = await readRequestBytes(request, 2 * 1024 * 1024);
    let parsedBody;
    try { parsedBody = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { return agentError(request, new SyntaxError("Expected UTF-8 JSON")); }
    renameLegacyTools(parsedBody);
    const refusal = authorize(parsedBody);
    if (refusal) return refusal;
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, sessionIdGenerator: undefined });
    const server = createRemoteMcpServer(request);
    try {
      await server.connect(transport);
      const reply = await withRateLimitChecked(() => transport.handleRequest(request, { parsedBody }));
      reply.headers.set("cache-control", "no-store");
      return reply;
    } finally { await server.close(); }
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return Response.json({ error: "MCP request exceeds 2 MiB; use file chunks" }, { status: 413 });
    return agentError(request, error);
  }
}

export const GET = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
export const DELETE = GET;
