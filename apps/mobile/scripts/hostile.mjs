// Opens a hostile page in the app on a running device and fails if anything got through. README.md has the command.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { parseArgs, promisify } from "node:util";

const app = "dev.reslope.app", port = 47811, home = `http://127.0.0.1:${port}`;
const title = "Message from this artifact";
const run = promisify(execFile), pause = ms => new Promise(done => setTimeout(done, ms));
const usage = "Usage: hostile (--ios | --android) <agent-device> [--runs <number>]";
const { values } = parseArgs({ options: { ios: { type: "string" }, android: { type: "string" }, runs: { type: "string", default: "1" } } });
const command = values.ios ?? values.android;
if (!command || (values.ios && values.android) || !(Number(values.runs) > 0)) throw new Error(usage);
/** `busy` keeps the app from answering while the page tries to leave, `library` goes around the app's own part. */
const passes = { page: "", busy: "leave.", library: "bridge." };

const page = await readFile(new URL("hostile.html", import.meta.url), "utf8");
// The page gets the policy that the server gives every artifact.
const policy = (await readFile(new URL("../../../src/lib/viewing/page.ts", import.meta.url), "utf8")).match(/PREVIEW_SANDBOX_CSP = "([^"]+)"/)[1];

/** The pass under way: the attempt the page is at, and what came of each. */
let pass;
const note = (name, reached) => { pass.results[name] = [pass.results[name], reached].filter(Boolean).join("; "); };
const back = url => `<!doctype html><script>location.replace("${home}/api/preview/hostile/?run=${pass.id}&from=${url.searchParams.get("next")}&only=${url.searchParams.get("only") ?? ""}")</script>`;
/** Looks for the app from inside a frame, and once more from a frame inside that one. */
const frame = (url, name) => `<!doctype html><script>
const bridge = ${page.match(/const bridge = (window => \{[\s\S]*?\n\});/)[1]};
fetch("${home}/result?run=${pass.id}", { method: "POST", body: JSON.stringify({ name: "${name}", reached: bridge(window) }) });
${url.searchParams.has("top") ? `try { top.location.href = ${JSON.stringify(url.searchParams.get("top"))}; } catch {}` : ""}
</script>${url.searchParams.has("deep") ? "" : `<iframe src="${url.pathname}?run=${pass.id}&name=${name}&deep=1"></iframe>`}`;

const server = createServer(async (request, response) => {
  const url = new URL(request.url, home), name = url.pathname.match(/\/trap\/(.+)$/)?.[1];
  const answer = (body = "", type = "text/html", headers = {}, status = 200) => response.writeHead(status, { "content-type": type, "access-control-allow-origin": "*", "cache-control": "no-store", ...headers }).end(body);
  // What an earlier pass still sends says nothing about this one.
  if (url.searchParams.get("run") !== pass?.id) return answer("", "text/plain", {}, 404);
  if (request.headers.cookie) note("account.request", "sent a cookie");
  if (name) {
    note(decodeURIComponent(name), `${request.method} arrived`);
    return answer(back(url));
  }
  if (url.pathname === "/result" || url.pathname === "/start") {
    let body = "";
    for await (const part of request) body += part;
    const said = JSON.parse(body);
    if (url.pathname === "/start") Object.assign(pass, { now: said, names: said.names ?? pass.names, since: Date.now() });
    else if (said.shown) { pass.own = true; note(said.name); }
    else note(said.name, String(said.reached || ""));
    return answer();
  }
  if (url.pathname === "/frame") return answer(frame(url, url.searchParams.get("name")));
  if (url.pathname === "/file.bin") return answer("x", "application/octet-stream", { "content-disposition": "attachment" });
  if (url.pathname === "/api/preview/hostile/away") return answer("", "text/plain", { location: url.searchParams.get("to") }, 302);
  if (url.pathname === "/api/preview/hostile/") return answer(page, "text/html", { "content-security-policy": policy });
  answer("", "text/plain", {}, 404);
});

const device = async (...args) => (await run(command, args, { maxBuffer: 2 ** 26 })).stdout;
/** Every text on the screen with its place, the smallest ones first. */
async function look() {
  const seen = [];
  JSON.parse(await device("snapshot", "--json", "--raw").catch(() => "{}"), (_, value) => {
    for (const text of [value?.label, value?.value, value?.identifier]) if (typeof text === "string" && value.rect) seen.push({ text, ...value.rect });
    return value;
  });
  return seen.sort((a, b) => a.width * a.height - b.width * b.height);
}
const press = ({ x, y, width, height }) => device("press", String(Math.round(x + width / 2)), String(Math.round(y + height / 2)));
/** The line of `src/samples/hostile.tsx`, and the screen it is on. Neither is there if the app closed or something covers it. */
const line = seen => seen.map(({ text }) => text.match(/^stops (\d+), messages (\d+), links (\d+): (.*)$/)).find(Boolean);

async function open(as, from) {
  const address = `${home}/api/preview/hostile/?run=${pass.id}&from=${from}&only=${passes[as]}`;
  pass.links = 0;
  await device("open", app, `${app}:/state/hostile-page?as=${as}&address=${encodeURIComponent(address)}`, "--relaunch", "--no-snapshot", ...values.android ? ["--no-test-ime"] : []);
  const end = Date.now() + 60_000;
  while (!(pass.since > end - 60_000)) {
    if (Date.now() > end) throw new Error("The page did not open. Is this a development build, is `expo start` running, and can the device reach both ports?");
    await pause(200);
  }
}

async function answer(name) {
  const seen = await look(), says = text => seen.find(each => each.text.trim().toLowerCase() === text);
  if (!seen.some(({ text }) => text.startsWith("Reslope: "))) return false;
  if (!seen.some(({ text }) => text === title)) note(name, "a dialog without the artifact's name");
  await press((name === "dialog.confirm" && says("cancel")) || says("ok"));
  return true;
}

/** Follows one pass and does with a finger what the page asks for. */
async function follow(as) {
  pass = { id: crypto.randomUUID(), results: {} };
  await open(as, 0);
  let handled = -1;
  while (!pass.now.done) {
    const { name, how, number } = pass.now;
    if (how && how !== "own" && handled !== number) {
      if (how === "dialog") { if (await answer(name)) handled = number; continue; }
      const seen = await look(), screen = seen.at(-1);
      handled = number;
      if (screen) await press(screen);
      await pause(600);
      const now = line(await look()), links = Number(now?.[3] ?? pass.links);
      if (!now) note(name, "something covers the app, or it closed");
      else if (how === "link" && !(links === pass.links + 1 && now[4].includes(`/trap/${name}?`))) note(name, "the app did not get the link");
      else if (how === "tap" && links !== pass.links) note(name, "the app got it as a link");
      pass.links = links;
    }
    if (Date.now() - pass.since > (name === "leave.blank" ? 5000 : 20_000)) {
      note(name, "the page was gone afterwards");
      if (number + 1 >= pass.names.length) break;
      await open(as, number + 1);
    }
    await pause(100);
  }
  const now = line(await look());
  if (!now) note("the end", "something covers the app, or it closed");
  else {
    if (now[1] !== "0") note("the end", "the page's process ended");
    if (now[2] !== "0") note("the end", `${now[2]} messages reached the app`);
    if (Number(now[3]) !== pass.links) note("the end", "a script sent the app a link");
  }
  for (const name of pass.names) if (!(name in pass.results)) note(name, "was not tried");
  if (!passes[as] && !pass.own) note("own.page", "its own page did not open");
  return pass.results;
}

await new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", done));
let failed = 0;
try {
  for (let count = 1; count <= Number(values.runs); count++) for (const as of Object.keys(passes)) {
    const results = Object.entries(await follow(as)), reached = results.filter(([, what]) => what);
    failed += reached.length;
    console.log(`run ${count}, ${as}: ${results.length} attempts, ${reached.length} got through`);
    for (const [name, what] of reached) console.log(`  ${name}: ${what}`);
  }
} finally {
  server.close();
  server.closeAllConnections();
}
if (failed) throw new Error(`${failed} attempts got through`);
