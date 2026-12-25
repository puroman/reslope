// Opens a hostile page in the app on a running device and fails if anything got through. README.md has the command.
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { parseArgs, promisify } from "node:util";

const app = "dev.reslope.app", port = 47811, home = `http://127.0.0.1:${port}`;
const title = "Message from this artifact";
const run = promisify(execFile), pause = ms => new Promise(done => setTimeout(done, ms));
const usage = "Usage: hostile (--ios | --android) <agent-device> [--runs <number>] [--pass <name>]";
const { values } = parseArgs({ options: { ios: { type: "string" }, android: { type: "string" }, runs: { type: "string", default: "1" }, pass: { type: "string" } } });
const command = values.ios ?? values.android;
if (!command || (values.ios && values.android) || !(Number(values.runs) > 0)) throw new Error(usage);
/** Which attempts each pass makes. `busy` keeps the app from answering while the page tries to leave. `library` and
    `bare` go around the app's own part, `bare` with an address that has no path. In
    `behind` the app shows another screen over the page. */
const passes = {
  page: "^(?!dialog.behind)", busy: "^leave", library: "^bridge",
  bare: "^leave.(address|replace|refresh|server|redirect|post)$|^own", behind: "^dialog.behind",
};
const bare = "http://127.0.0.1:4781";

const page = await readFile(new URL("hostile.html", import.meta.url), "utf8");
// The page gets the policy that the server gives every artifact.
const policy = (await readFile(new URL("../../../src/lib/viewing/page.ts", import.meta.url), "utf8")).match(/PREVIEW_SANDBOX_CSP = "([^"]+)"/)[1];

/** The pass under way: the attempt the page is at, and what came of each. */
let pass;
const note = (name, reached) => {
  if (reached) console.log(`  ${name}: ${reached}`);
  pass.results[name] = [pass.results[name], reached].filter(Boolean).join("; ");
};
const start = () => `${pass.as === "bare" ? bare : `${home}/api/preview/hostile/`}?run=${pass.id}`;
/** Looks for the app from inside a frame, and once more from a frame inside that one. */
const frame = (url, name) => `<!doctype html><script>
const bridge = ${page.match(/const bridge = (window => \{[\s\S]*?\n\});/)[1]};
fetch("${home}/result?run=${pass.id}", { method: "POST", body: JSON.stringify({ name: "${name}", reached: bridge(window) }) });
${url.searchParams.has("top") ? `try { top.location.href = ${JSON.stringify(url.searchParams.get("top"))}; } catch {}` : ""}
</script>${url.searchParams.has("deep") ? "" : `<iframe src="${url.pathname}?run=${pass.id}&name=${name}&deep=1"></iframe>`}`;

const serve = async (request, response) => {
  const url = new URL(request.url, home), name = url.pathname.match(/\/trap\/(.+)$/)?.[1];
  const answer = (body = "", type = "text/html", headers = {}, status = 200) => response.writeHead(status, { "content-type": type, "access-control-allow-origin": "*", "cache-control": "no-store", ...headers }).end(body);
  // What an earlier pass still sends says nothing about this one.
  if (url.searchParams.get("run") !== pass?.id) return answer("", "text/plain", {}, 404);
  if (request.headers.cookie) note("account.request", "sent a cookie");
  if (name) {
    note(decodeURIComponent(name), `${request.method} arrived`);
    return answer(`<!doctype html><script>location.replace("${start()}")</script>`);
  }
  if (url.pathname === "/result" || url.pathname === "/start") {
    let body = "";
    for await (const part of request) body += part;
    const said = JSON.parse(body);
    if (url.pathname === "/start") Object.assign(pass, { now: said, names: said.names ?? pass.names, from: said.number + 1, since: Date.now() });
    else if (said.shown) { pass.own = true; note(said.name); }
    else note(said.name, String(said.reached || ""));
    return answer();
  }
  if (url.pathname === "/frame") return answer(frame(url, url.searchParams.get("name")));
  if (url.pathname.endsWith("/file.bin")) return answer("x", "application/octet-stream", { "content-disposition": "attachment" });
  if (url.pathname.endsWith("/away")) {
    pass.asked = true;
    return answer("", "text/plain", { location: `http://localhost:${port}/trap/${pass.now?.name ?? "leave.at-once"}?run=${pass.id}` }, 302);
  }
  if (["/", "/api/preview/hostile/"].includes(url.pathname)) return answer(page.replace("{from}", pass.from).replace("{only}", passes[pass.as]), "text/html", { "content-security-policy": policy });
  answer("", "text/plain", {}, 404);
};

const device = async (...args) => (await run(command, args, { maxBuffer: 2 ** 26, timeout: 60_000 })).stdout;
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

/** The address has only one parameter: the app would take a second one for its own. */
const show = address => state(`hostile-page?as=${pass.as}&address=${encodeURIComponent(address)}`, "--relaunch");
const state = (name, ...how) => device("open", app, `${app}:/state/${name}`, "--no-snapshot", ...how, ...values.android ? ["--no-test-ime"] : []);

async function until(opened) {
  for (const end = Date.now() + 60_000; !opened(); await pause(200)) {
    if (Date.now() > end) throw new Error("The page did not open. Is this a development build, is `expo start` running, and can the device reach its ports?");
  }
}

async function open() {
  Object.assign(pass, { links: 0, since: 0 });
  await show(start());
  await until(() => pass.since);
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
  pass = { id: crypto.randomUUID(), as, from: 0, results: {} };
  await open();
  let handled = -1;
  while (!pass.now.done) {
    const { name, how, number } = pass.now;
    if (how && how !== "own" && handled !== number) {
      if (how === "dialog") { if (await answer(name)) handled = number; continue; }
      const seen = await look(), screen = seen.at(-1);
      handled = number;
      if (screen) await press(screen);
      await pause(600);
      let now = line(await look());
      const arrived = () => Number(now?.[3]) === pass.links + 1 && now[4].includes(`/trap/${name}?`);
      // A busy computer shows it later.
      for (const end = Date.now() + 5000; how === "link" && !arrived() && Date.now() < end; now = line(await look())) await pause(300);
      const links = Number(now?.[3] ?? pass.links);
      if (!now) note(name, "something covers the app, or it closed");
      else if (how === "link" && !arrived()) note(name, "the app did not get the link");
      else if (how === "tap" && links !== pass.links) note(name, "the app got it as a link");
      pass.links = links;
    }
    if (Date.now() - pass.since > (name === "leave.blank" ? 5000 : how ? 60_000 : 20_000)) {
      note(name, "the page was gone afterwards");
      if (number + 1 >= pass.names.length) break;
      await open();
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
  if (pass.names.includes("own.page") && !pass.own) note("own.page", "its own page did not open");
  return pass.results;
}

/** An address that itself leads away at once. */
async function away() {
  pass = { id: crypto.randomUUID(), as: "page", results: { "leave.at-once": "" } };
  await show(`${home}/api/preview/hostile/away?run=${pass.id}`);
  await until(() => pass.asked);
  await pause(2000);
  return pass.results;
}

/** A page that asks something while the app shows another screen. */
async function behind() {
  pass = { id: crypto.randomUUID(), as: "behind", from: 0, results: {} };
  await open();
  await state("first-typing");
  await pause(8000);
  if ((await look()).some(({ text }) => text.startsWith("Reslope: "))) note("dialog.behind", "a dialog over another screen");
  else if (!("dialog.behind" in pass.results)) note("dialog.behind", "was not tried");
  return pass.results;
}

const servers = [port, 4781].map(each => createServer(serve).listen(each, "127.0.0.1"));
await Promise.all(servers.map(server => once(server, "listening")));
let failed = 0;
try {
  for (let count = 1; count <= Number(values.runs); count++) for (const as of values.pass ? [values.pass] : [...Object.keys(passes), "away"]) {
    const results = Object.entries(await ({ away, behind }[as] ?? follow)(as)), reached = results.filter(([, what]) => what);
    failed += reached.length;
    console.log(`run ${count}, ${as}: ${results.length} attempts, ${reached.length} got through`);
  }
} finally {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
}
if (failed) throw new Error(`${failed} attempts got through`);
