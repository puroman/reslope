import { server } from "./server";
import type { Connection, ConnectionInput, Tokens } from "./storage";

export interface CliConfig {
  baseUrl?: string;
  email?: string;
  /** File names from the CLI tokens directory, with their contents. */
  tokens: Readonly<Record<string, string>>;
  /** Other explicitly confirmed server URLs. Never inferred from filenames. */
  knownBaseUrls?: readonly string[];
}

export interface ImportResult {
  connections: Connection[];
  insecureHttp: string[];
  skipped: { key: string; reason: "unknown-url" | "ambiguous-url" | "empty-token" }[];
}

// Matches cli/src/config.ts. This transformation cannot safely be inverted.
function hostKey(base: string) {
  return new URL(base).host.toLowerCase().replace(/[^a-z0-9.-]/g, "_");
}

export async function importCli(config: CliConfig, add: (input: ConnectionInput, tokens?: Tokens) => Promise<Connection>) {
  const result: ImportResult = { connections: [], skipped: [], insecureHttp: [] };
  const current = config.baseUrl ? server(config.baseUrl, true).baseUrl : undefined;
  const candidates = new Map<string, Set<string>>();
  for (const value of [current, ...(config.knownBaseUrls ?? [])]) {
    if (!value) continue;
    const { baseUrl } = server(value, true);
    const key = hostKey(baseUrl);
    const urls = candidates.get(key) ?? new Set();
    urls.add(baseUrl);
    candidates.set(key, urls);
  }
  const imports = new Map<string, Tokens | undefined>();
  if (current) imports.set(current, undefined);
  for (const [key, value] of Object.entries(config.tokens)) {
    const urls = candidates.get(key);
    if (!urls) result.skipped.push({ key, reason: "unknown-url" });
    else if (urls.size !== 1) result.skipped.push({ key, reason: "ambiguous-url" });
    else if (!value.trim()) result.skipped.push({ key, reason: "empty-token" });
    else imports.set([...urls][0], { accessToken: value.trim() });
  }
  for (const [baseUrl, tokens] of imports) {
    const account = baseUrl === current ? { email: config.email } : {};
    const added = await add({ baseUrl, account, allowInsecureHttp: true }, tokens);
    result.connections.push(added);
    if (added.allowInsecureHttp) result.insecureHttp.push(added.id);
  }
  return result;
}
