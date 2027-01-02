import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { vi } from "vitest";
import { siteOperation } from "@reslope/contracts/site-operations";
import { run } from "../../cli/src/cli.js";
import { flagOf, siteOperations } from "../../cli/src/sites.js";
import { call, origin } from "./sites-api";

export interface Answer { status: number; code: string | null; json: any }
/** One operation, as an agent asks for it over one of the three interfaces. */
export type Ask = (token: string | null, name: string, input: Record<string, any>) => Promise<Answer>;

const addressOf = (name: string, input: Record<string, any>) => siteOperation(name)!.path.replace(/\{(\w+)\}/g, (_, field: string) => encodeURIComponent(String(input[field])));

const http: Ask = async (token, name, input) => {
  const { method, path } = siteOperation(name)!, rest = { ...input };
  let address = addressOf(name, input);
  for (const [, field] of path.matchAll(/\{(\w+)\}/g)) delete rest[field];
  if (method === "GET" && Object.keys(rest).length) address += "?" + new URLSearchParams(Object.entries(rest).map(([key, value]) => [key, String(value)]));
  const { status, json } = await call(token, method, address, method === "GET" ? undefined : rest);
  return { status, json, code: json?.code ?? null };
};

const mcp: Ask = async (token, name, input) => {
  const tool = siteOperation(name)!.method === "GET" ? "reslope_sites_read" : "reslope_sites_write";
  const answer = await call(token, "POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: { operation: name, arguments: input } } },
    { accept: "application/json, text/event-stream" });
  const reply = answer.json ?? JSON.parse(/^data: (.*)$/m.exec(answer.text)?.[1] ?? "null");
  if (!reply?.result) return { status: answer.status, code: reply?.code ?? null, json: reply };
  const json = JSON.parse(reply.result.content[0].text);
  return reply.result.isError ? { status: json.status, code: json.code, json } : { status: 200, code: null, json };
};

/** The words that a person would type for the same request. */
function typed(name: string, input: Record<string, any>, dir: string) {
  const { cli, address, properties, file, folder, secret } = siteOperations.find(operation => operation.name === name)!, source = file ?? folder, options: string[] = [];
  const write = (path: string, content: string | Buffer) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), content); return join(dir, path); };
  const values = address.map(field => String(input[field]));
  if (source && !address.includes(source) && input[source] !== undefined) {
    if (folder) {
      for (const [path, content] of Object.entries<string | { base64: string }>(input[source])) write("files/" + path, typeof content === "string" ? content : Buffer.from(content.base64, "base64"));
      values.push(join(dir, "files"));
    } else if (properties[source].type !== "string") values.push(write("input.json", JSON.stringify(input[source])));
    else values.push(write("input", /base64/i.test(properties[source].description ?? "") ? Buffer.from(input[source], "base64") : input[source]));
  }
  for (const [field, value] of Object.entries(input)) {
    if (address.includes(field) || field === source) continue;
    const flag = field === "expiresInDays" ? "--expires" : flagOf(field);
    if (typeof value === "boolean") options.push(value ? flag : "--no-" + flag.slice(2));
    else options.push(`${flag}=${Array.isArray(value) && value.every(item => typeof item === "string") ? value.join(",") : typeof value === "object" ? JSON.stringify(value) : value}`);
  }
  return { args: [...cli.split(" "), ...options, ...(secret ? ["--out", join(dir, "secret")] : []), "--json", "--", ...values], secret };
}

const cli: Ask = async (token, name, input) => {
  const dir = mkdtempSync(join(tmpdir(), "sites-cli-")), out: string[] = [], err: string[] = [];
  let status = 0, json: any = null;
  const send: typeof fetch = async (url, init) => {
    const request = new Request(url, init), { pathname, search } = new URL(request.url), text = await request.text();
    const answer = await call(null, request.method, pathname + search, text ? JSON.parse(text) : undefined, Object.fromEntries(request.headers));
    // After a refusal the command also asks the server which version it is.
    if (request.method === siteOperation(name)!.method && pathname === addressOf(name, input)) ({ status, json } = answer);
    return new Response(answer.text, { status: answer.status, headers: answer.headers });
  };
  vi.stubGlobal("fetch", send);
  vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
  vi.stubEnv("RESLOPE_URL", origin);
  vi.stubEnv("RESLOPE_TOKEN", token ?? undefined);
  try {
    const { args, secret } = typed(name, input, dir);
    const exit = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" });
    if (!status) throw new Error(`reslope ${args.join(" ")} sent nothing: ${err.join("\n")}`);
    if ((exit === 0) !== (status === 200)) throw new Error(`reslope ${args.join(" ")} ended with ${exit} after ${status}: ${err.join("\n")}`);
    if (status === 200) {
      json = JSON.parse(out.join("\n"));
      // The command keeps a secret out of its output. Whoever runs it reads the file.
      if (secret) json[secret] = readFileSync(join(dir, "secret"), "utf8").trim();
    }
    return { status, json, code: status === 200 ? null : json?.code ?? null };
  } finally {
    vi.unstubAllGlobals();
    for (const key of ["RESLOPE_CONFIG_DIR", "RESLOPE_URL", "RESLOPE_TOKEN"]) vi.stubEnv(key, undefined);
    rmSync(dir, { recursive: true, force: true });
  }
};

export const interfaces = { http, mcp, cli } satisfies Record<string, Ask>;
