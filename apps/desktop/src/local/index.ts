import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { app } from "electron";
import { createAccess } from "../agents/access";
import { fetchIn } from "../network";
import { createLibrary, domain } from "./library";
import { createLog } from "./log";
import { createLibraryRequests } from "./requests";
import { Ended, watch } from "./watch";

/** Its id in the list of servers. */
export const here = "this-computer";
/** The browser session of the library on this computer. It has nothing of any server. */
export const partition = "persist:" + here;

/** Has to run before the app is ready. Otherwise Chromium first asks for the library at ::1, and another program could answer there and get the proof. */
export const keepNamesHere = () => app.commandLine.appendSwitch("host-resolver-rules", `MAP *.${domain} 127.0.0.1`);

/** The proof opens the session once. Returns the account of the library's person. Neither it nor what the network says about the request goes into an error. */
async function open(address: string, proof: string) {
  const answer = await fetchIn(partition)(address + "/api/v1/auth/local-session", { method: "POST", credentials: "include", redirect: "error", headers: { authorization: "Bearer " + proof } })
    .catch(() => null);
  const owner = answer?.ok && (await answer.json().catch(() => null))?.account?.id;
  if (!owner) throw new Ended("failed", `The library did not open the app's session (${answer?.status ?? "no answer"})`);
  return owner as string;
}

/** The library on this computer, with the programs in `parts`. Nothing runs before `start`. `opening` hears the address before the app's session is opened there. */
export function createLocal(parts: string, data: string, changed: () => void, opening: (address: string) => void) {
  const log = createLog(join(data, "this-computer.log")), say = (text: string) => log.write("app", text);
  const requests = createLibraryRequests(fetchIn(partition));
  let answers = () => false;
  parts = resolve(parts);
  const folder = join(data, "library"), local = watch(createLibrary({ parts, folder, log, open: async (address, proof, serves) => {
    answers = serves;
    opening(address);
    requests.opened({ address, owner: await open(address, proof), serves });
  } }), { say, changed });
  /** SECURITY: Bun reads no `.env`, `bunfig.toml`, `tsconfig.json` or `jsconfig.json` of the folder that the agent works in, or of one above it. Those could make it run other code, which would get the token. */
  // On macOS Bun otherwise sends a report to its makers when it crashes. Every agent can start it this way, whatever its settings can say about the environment.
  const command = ["/usr/bin/env", "DO_NOT_TRACK=1", join(parts, "bin/bun"), "--no-env-file", "--config=/dev/null", "--tsconfig-override=/dev/null", join(parts, "server/app/local/agent-bridge.mjs")];
  return {
    ...local,
    /** The agents that may use it. */
    access: createAccess({ library: folder, command, name: process.platform === "darwin" ? "reslope-this-mac" : "reslope-this-computer", say, ask: async (method, id, body) => {
      const answer = await requests.fetch(`/api/v1/me/tokens${id ? "/" + encodeURIComponent(id) : ""}`, { method, signal: AbortSignal.timeout(10_000),
        ...body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } });
      return { status: answer.status, body: await answer.json().catch(() => null) };
    } }),
    /** What the app itself asks the library. See requests.ts. */
    fetch: requests.fetch,
    log: log.path,
    /** Writes into that log. */
    say,
    folder,
    /** Whether a first start has made one. */
    exists: () => readdir(folder).then(names => names.some(name => /^database-\d+$/.test(name)), () => false),
    /** Whether the library's server has its address now. If not, another program can have it, also while the state is still "running". */
    answers: () => answers(),
    async stop() {
      await local.stop();
      await log.written();
    },
  };
}
