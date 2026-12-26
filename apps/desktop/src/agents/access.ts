import { mkdir, readFile, rm } from "node:fs/promises";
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
}

/** Nothing for a file that is not there. */
export const readKept = <T>(path: string): Promise<T | undefined> => readFile(path, "utf8").then(JSON.parse, error => {
  if (error.code === "ENOENT") return undefined;
  throw error;
});

/** As a shell takes it as one word. */
const quote = (word: string) => /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/** The accesses of agents to the library on this computer. Each is a personal token in a file of its own that only this person can read. */
export function createAccess({ library, command, name, ask }: Options) {
  const folder = accessFolder(library), file = (agent: Agent) => join(folder, agent + ".json");
  const read = (agent: Agent) => readKept<{ id: string; token: string }>(file(agent));
  let last: Promise<unknown> = Promise.resolve();
  /** One after the other, so that no list is older than a token that is just made. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };
  function textFor(agent: Agent) {
    const [program, ...values] = [...command, file(agent)];
    if (agent === "cursor") return JSON.stringify({ mcpServers: { [name]: { command: program, args: values } } }, null, 2);
    return [...agent === "claude" ? ["claude", "mcp", "add", "--scope", "user"] : ["codex", "mcp", "add"], name, "--", program, ...values].map(quote).join(" ");
  }
  return {
    textFor,
    list: () => inTurn(async () => {
      const answer = await ask("GET").catch(() => null), tokens = answer?.status === 200 ? (answer.body as { tokens: { id: string; createdAt: number; lastUsedAt: number | null }[] }).tokens : null;
      const found: Access[] = [];
      for (const agent of names) {
        const kept = await read(agent);
        if (!kept) continue;
        const token = tokens?.find(({ id }) => id === kept.id);
        // Its token has ended in the library itself, or the database is an older one now.
        if (tokens && !token) await rm(file(agent), { force: true });
        else found.push({ agent, text: textFor(agent), ...token && { since: token.createdAt, used: token.lastUsedAt ?? undefined } });
      }
      return found;
    }),
    connect: (agent: Agent) => inTurn(async () => {
      if (await read(agent)) return;
      const { status, body } = await ask("POST", undefined, { name: agents[agent] });
      if (status !== 201) throw new Error(`The library made no access for the agent (${status})`);
      const { id, token } = body as { id: string; token: string };
      try {
        await mkdir(folder, { recursive: true, mode: 0o700 });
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
      const { status } = await ask("DELETE", kept.id);
      if (status !== 200 && status !== 404) throw new Error(`The library did not end the access of the agent (${status})`);
      await rm(file(agent), { force: true });
    }),
  };
}
