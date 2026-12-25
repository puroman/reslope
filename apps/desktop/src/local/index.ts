import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { app } from "electron";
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
  let answers = () => false;
  const folder = join(data, "library"), local = watch(createLibrary({ parts: resolve(parts), folder, log, open: (address, proof, serves) => {
    answers = serves;
    opening(address);
    return open(address, proof);
  } }), { say, changed });
  return {
    ...local,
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
