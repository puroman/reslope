import { closeSync, fstatSync, writeSync } from "node:fs";
import { prepareLocalOwner } from "@/lib/application/identity/local-owner";
import { config } from "@/lib/config";
import type { Handler } from "./http/bun";
import { inProcess, localFront, type WebHandler } from "./http/local-front";
import { applyLocalSettings } from "./local-settings";
import { startServer } from "./run";

type CreateWebHandler = (options: { apiBaseUrl: string; fetch: ReturnType<typeof inProcess>; basePath: string; publicUrl: string }) => WebHandler;

/** The parent process opens this pipe. Arguments, the environment, files and logs can be read by others. */
const channel = 3;
function assertChannel() {
  let open = false;
  try {
    const stat = fstatSync(channel);
    // On macOS an event queue of the runtime takes the free number. It looks like a pipe without an inode.
    open = stat.isSocket() || (stat.isFIFO() && stat.ino !== 0);
  } catch { /* Nothing was inherited. */ }
  if (!open) throw new Error(`Local mode must be started by an app that opens a pipe on file descriptor ${channel}.`);
}

/** Runs the API and the web app for one owner on one loopback port. */
export function startLocalServer(createWebHandler: CreateWebHandler) {
  return startServer(() => {
    assertChannel();
    process.umask(0o077);
    applyLocalSettings();
    let owner: Awaited<ReturnType<typeof prepareLocalOwner>>;
    let api: Handler;
    let answer: Handler = () => new Response("Starting", { status: 503 });
    return {
      async prepare() { owner = await prepareLocalOwner(); },
      front(routes) {
        api = routes;
        return request => answer(request);
      },
      async announce(address) {
        // Only now is the port ours. A start that fails before must not touch the running server's session.
        await owner.endEarlierSessions();
        // Origin checks compare with this address. Without it they would trust the request's own Host.
        const origin = process.env.RESLOPE_PUBLIC_URL = config.publicUrl || address;
        const web = createWebHandler({ apiBaseUrl: origin, fetch: inProcess(api), basePath: "", publicUrl: origin });
        answer = localFront({ origin, api, web, openSession: owner.open });
        writeSync(channel, JSON.stringify({ url: origin, proof: owner.proof }) + "\n");
        closeSync(channel);
      },
    };
  });
}
