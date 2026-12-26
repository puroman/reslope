import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { app } from "electron";
import { createAccess } from "../agents/access";
import { fetchIn } from "../network";
import { createLibrary, domain } from "./library";
import { createLog } from "./log";
import { Ended, watch } from "./watch";

/** Its id in the list of servers. */
export const here = "this-computer";
/** The browser session of the library on this computer. It has nothing of any server. */
export const partition = "persist:" + here;

/** Has to run before the app is ready. Otherwise Chromium first asks for the library at ::1, and another program could answer there and get the proof. */
export const keepNamesHere = () => app.commandLine.appendSwitch("host-resolver-rules", `MAP *.${domain} 127.0.0.1`);

/** The proof opens the session once. Neither it nor what the network says about the request goes into an error. */
async function open(address: string, proof: string) {
  const answer = await fetchIn(partition)(address + "/api/v1/auth/local-session", { method: "POST", credentials: "include", redirect: "error", headers: { authorization: "Bearer " + proof } })
    .catch(() => null);
  if (!answer?.ok) throw new Ended("failed", `The library did not open the app's session (${answer?.status ?? "no answer"})`);
}

/** The library on this computer, with the programs in `parts`. Nothing runs before `start`. `opening` hears the address before the app's session is opened there. */
export function createLocal(parts: string, data: string, changed: () => void, opening: (address: string) => void) {
  const log = createLog(join(data, "this-computer.log")), say = (text: string) => log.write("app", text);
  let answers = () => false, now = "";
  parts = resolve(parts);
  const folder = join(data, "library"), local = watch(createLibrary({ parts, folder, log, open: (address, proof, serves) => {
    answers = serves;
    now = address;
    opening(address);
    return open(address, proof);
  } }), { say, changed });
  /** SECURITY: Bun reads no `.env`, `bunfig.toml`, `tsconfig.json` or `jsconfig.json` of the folder that the agent works in, or of one above it. Those could make it run other code, which would get the token. */
  const command = [join(parts, "bin/bun"), "--no-env-file", "--config=/dev/null", "--tsconfig-override=/dev/null", join(parts, "server/app/local/agent-bridge.mjs")];
  return {
    ...local,
    /** The agents that may use it. */
    access: createAccess({ library: folder, command, name: process.platform === "darwin" ? "reslope-this-mac" : "reslope-this-computer", say, ask: async (method, id, body) => {
      if (local.state().is !== "running" || !answers()) throw new Error("The library does not run");
      const answer = await fetchIn(partition)(`${now}/api/v1/me/tokens${id ? "/" + encodeURIComponent(id) : ""}`, { method, credentials: "include", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { origin: now, ...body && { "content-type": "application/json" } }, body: body && JSON.stringify(body) });
      return { status: answer.status, body: await answer.json().catch(() => null) };
    } }),
    log: log.path,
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
