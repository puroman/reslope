/** The app, as far as its library sees it, without a window. app.mts <parts> <data> [pauses before restarts, in ms]. Says each state as a line of JSON, and hears "start" and "quit". */
import { request } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createLibrary } from "../src/local/library";
import { createLog } from "../src/local/log";
import { watch } from "../src/local/watch";

const [, , parts, data, pauses = "100,200,300"] = process.argv, log = createLog(join(data, "log.txt"));
const tell = (what: object) => process.stdout.write(JSON.stringify(what) + "\n");
/** What the browser session does in the app. */
const open = (address: string, proof: string) => new Promise<void>((done, failed) => {
  const { host, port } = new URL(address);
  request({ host: "127.0.0.1", port, path: "/api/v1/auth/local-session", method: "POST", headers: { host, authorization: "Bearer " + proof } }, answer => {
    tell({ proof, cookie: answer.headers["set-cookie"]?.[0].split(";")[0] });
    answer.resume().once("end", done);
  }).once("error", failed).end();
});
const local = watch(createLibrary({ parts, folder: join(data, "My Library"), log, open }), {
  say: text => log.write("app", text), changed: () => tell(local.state()), pauses: pauses.split(",").map(Number),
});
createInterface({ input: process.stdin }).on("line", async line => {
  if (line === "start") return local.start();
  await local.stop();
  await log.written();
  process.exit();
});
void local.start();
