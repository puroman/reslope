import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { replaceFile } from "../store";
import { agents, names, type Access, type Agent } from "./names";

/** Where the library's server is, while it runs. The bridge reads this for each request. */
export interface Running { address: string; pid: number }
export const runningFile = (library: string) => join(library, "running.json");
export const accessFolder = (library: string) => join(library, "agents");

interface Options {
  library: string;
  /** What the agent starts, up to the file of its access. */
  command: string[];
  /** The name of the library in the settings of an agent. */
  name: string;
  /** Asks the library as its person, at the place of their tokens. It fails when the library does not run. */
  ask(method: "GET" | "POST" | "DELETE", id?: string, body?: object): Promise<{ status: number; body: unknown }>;
  /** Writes a line to the log. */
  say(text: string): void;
}
interface Token { id: string; createdAt: number; lastUsedAt: number | null }

/** What one of the two files says. Nothing if it is not there, or damaged. The error for a damaged one could quote the token, so it goes nowhere. */
export async function readKept<Kept extends object>(path: string, fields: { [Field in keyof Kept]: "string" | "number" }) {
  const text = await readFile(path, "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  try {
    const kept = JSON.parse(text);
    if (Object.entries(fields).every(([field, type]) => kept[field] && typeof kept[field] === type)) return kept as Kept;
  } catch {}
}

export const readAccess = (path: string) => readKept<{ id: string; token: string }>(path, { id: "string", token: "string" });

/** As a shell takes it as one word. */
const quote = (word: string) => /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/** The accesses of agents to the library on this computer. Each is a personal token in a file of its own that only this person can read. */
export function createAccess({ library, command, name, ask, say }: Options) {
  const folder = accessFolder(library), file = (agent: Agent) => join(folder, agent + ".json");
  // Keep the revocation id independently of the bridge file. Names are not unique.
  const receipt = (agent: Agent) => join(folder, agent + ".receipt");
  const digest = async (token: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("hex");
  async function read(agent: Agent) {
    const kept = await readAccess(file(agent));
    const saved = await readKept<{ id: string; digest: string }>(receipt(agent), { id: "string", digest: "string" });
    if (!saved) {
      // Upgrade an existing access while its bridge file is still intact.
      if (kept) await replaceFile(receipt(agent), JSON.stringify({ id: kept.id, digest: await digest(kept.token) }))
        .catch(() => say("Could not keep the revocation id of an agent"));
      return kept;
    }
    return { id: saved.id, token: kept?.id === saved.id && await digest(kept.token) === saved.digest ? kept.token : undefined };
  }
  let last: Promise<unknown> = Promise.resolve();
  /** One after the other, so that no list is older than a token that is just made. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };
  /** The tokens that the library still takes. */
  async function known() {
    const { status, body } = await ask("GET");
    if (status !== 200) throw new Error(`The library does not name its tokens (${status})`);
    return (body as { tokens: Token[] }).tokens;
  }
  /** Tidies up after a token that has ended. In a folder that nobody may change, the file can still be emptied. */
  const forget = (agent: Agent) => Promise.all([file(agent), receipt(agent)].map(path => rm(path, { force: true }).catch(error => {
    say(`The file of an agent without access is still there: ${error.message}`);
    return writeFile(path, "").catch(() => {});
  })));
  async function revoke(id: string) {
    const { status } = await ask("DELETE", id);
    if (status !== 200 && status !== 404) throw new Error(`The library did not end the access of the agent (${status})`);
  }
  function textFor(agent: Agent) {
    const [program, ...values] = [...command, file(agent)];
    if (agent === "cursor") return JSON.stringify({ mcpServers: { [name]: { command: program, args: values } } }, null, 2);
    return [...agent === "claude" ? ["claude", "mcp", "add", "--scope", "user"] : ["codex", "mcp", "add"], name, "--", program, ...values].map(quote).join(" ");
  }
  return {
    textFor,
    list: () => inTurn(async () => {
      const tokens = await known().catch(() => null), found: Access[] = [];
      for (const agent of names) {
        const kept = await read(agent).catch(error => say(`The file of an agent cannot be read: ${error.message}`));
        if (!kept?.token) continue;
        const token = tokens?.find(({ id }) => id === kept.id);
        // Its token has ended in the library itself, or the database is an older one now.
        if (tokens && !token) await forget(agent);
        else found.push({ agent, text: textFor(agent), ...token && { since: token.createdAt, used: token.lastUsedAt ?? undefined } });
      }
      return found;
    }),
    connect: (agent: Agent) => inTurn(async () => {
      const kept = await read(agent);
      if (kept && (await known()).some(({ id }) => id === kept.id)) {
        if (kept.token) return;
        await revoke(kept.id);
      }
      const { status, body } = await ask("POST", undefined, { name: agents[agent] });
      if (status !== 201) throw new Error(`The library made no access for the agent (${status})`);
      const { id, token } = body as { id: string; token: string };
      try {
        await mkdir(folder, { recursive: true, mode: 0o700 });
        await replaceFile(receipt(agent), JSON.stringify({ id, digest: await digest(token) }));
        await replaceFile(file(agent), JSON.stringify({ id, token }));
      } catch (error) {
        // Nobody could use it, or end it here.
        await ask("DELETE", id).catch(() => {});
        throw error;
      }
    }),
    /** Fails and keeps the file when the library has not ended the token, so that nobody takes an access for gone that is not. */
    disconnect: (agent: Agent) => inTurn(async () => {
      const kept = await read(agent);
      if (!kept) return;
      await revoke(kept.id);
      await forget(agent);
    }),
  };
}
