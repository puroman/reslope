import { PayloadTooLargeError, readRequestBytes } from "@/lib/api-http";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { admitAgent, agentError } from "@/lib/application/agent-access";
import { config } from "@/lib/config";
import { withRateLimitChecked } from "@/lib/ratelimit";
import { createRemoteMcpServer } from "./server";

export async function POST(request: Request) {
  // Sites takes pictures inside the call. Everything else has its own way for large files.
  const MOST_MIB = config.hostedSites ? 16 : 2;
  try {
    const authorize = await admitAgent(request);
    if (authorize instanceof Response) return authorize;
    const bytes = await readRequestBytes(request, MOST_MIB * 1024 * 1024);
    let parsedBody;
    try { parsedBody = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { return agentError(request, new SyntaxError("Expected UTF-8 JSON")); }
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
    if (error instanceof PayloadTooLargeError) return Response.json({ error: `MCP request exceeds ${MOST_MIB} MiB; use file chunks` }, { status: 413 });
    return agentError(request, error);
  }
}

export const GET = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
export const DELETE = GET;
