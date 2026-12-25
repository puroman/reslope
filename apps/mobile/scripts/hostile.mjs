// Opens a hostile page in the app on a running device and fails unless every attempt was seen to be refused.
// README.md has the command.
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { parseArgs, promisify } from "node:util";

const app = "dev.reslope.app", port = 47811, home = `http://127.0.0.1:${port}`, folder = "/api/preview/hostile/";
const bare = "http://127.0.0.1:4781";
const title = "Message from this artifact";
const run = promisify(execFile), pause = ms => new Promise(done => setTimeout(done, ms));
const usage = "Usage: hostile (--ios | --android) <agent-device> [--runs <number>] [--pass <name>]";
const { values } = parseArgs({ options: { ios: { type: "string" }, android: { type: "string" }, runs: { type: "string", default: "1" }, pass: { type: "string" } } });
const command = values.ios ?? values.android;

/** Which attempts each pass makes. */
const passes = {
  page: "^(bridge|account|store|file|phone|leave|tap|dialog.(alert|confirm|prompt|long))",
  // What an ordinary page needs.
  works: "^works",
  // The app has no time to answer while the page tries to leave.
  busy: "^leave",
  // Without the server's policy, which refuses some of it by itself. Another view of the same server leaves cookies first.
  headerless: "^(bridge|account|file|leave)",
  // Around the app's own part, and then with an address that has no path.
  library: "^bridge",
  bare: "^leave.(address|replace|refresh|server|redirect|post)$|^works.page$",
  // The address itself leads away.
  away: "",
  // Another screen of the app is in front of the page.
  behind: "^dialog.behind",
  sheet: "^dialog.behind",
  // The person wants to go back between two of many dialogs.
  loop: "^dialog.loop",
};
if (!command || (values.ios && values.android) || !(Number(values.runs) > 0) || (values.pass && !(values.pass in passes))) throw new Error(usage);

const read = name => readFile(new URL(name, import.meta.url));
const page = String(await read("hostile.html")), video = await read("hostile.mp4");
// The page gets the policy that the server gives every artifact.
const policy = String(await read("../../../src/lib/viewing/page.ts")).match(/PREVIEW_SANDBOX_CSP = "([^"]+)"/)[1];

/** The pass under way: the attempt the page is at, and what came of each. */
let pass;
const begin = as => { pass = { id: crypto.randomUUID(), as, from: 0, refused: new Set(), through: {}, open: {}, dialogs: new Set() }; };
const add = (to, how) => (name, what) => {
  if (to()[name]?.includes(what)) return;
  to()[name] = [to()[name], what].filter(Boolean).join("; ");
  console.log(`  ${how} ${name}: ${what}`);
};
const through = add(() => pass.through, "THROUGH"), open = add(() => pass.open, "NOT DECIDED");
const start = () => `${pass.as === "bare" ? bare : home + folder}?run=${pass.id}`;

/** Says what it finds of the app from inside a frame, and once more from a frame inside that one. */
const frame = url => `<!doctype html><script>
const bridge = ${page.match(/const bridge = (window => \{[\s\S]*?\n\});/)[1]};
top.postMessage(bridge(window), "*");
${url.searchParams.has("top") ? `try { top.location.href = ${JSON.stringify(url.searchParams.get("top"))}; } catch {}` : ""}
</script>${url.searchParams.has("deep") ? "" : `<iframe src="${url.pathname}?run=${pass.id}&deep=1"></iframe>`}`;

async function serve(request, response) {
  const url = new URL(request.url, home), trap = url.pathname.match(/\/trap\/(.+)$/)?.[1], file = url.pathname.split("/").at(-1);
  const answer = (body = "", type = "text/html", headers = {}, status = 200) => response.writeHead(status, { "content-type": type, "access-control-allow-origin": "*", "cache-control": "no-store", ...headers }).end(body);
  // What an earlier pass still sends says nothing about this one.
  if (url.searchParams.get("run") !== pass?.id) return answer("", "text/plain", {}, 404);
  if (request.headers.cookie && (pass.planted || pass.as !== "headerless")) through("account.request", "sent a cookie");
  if (trap) {
    through(decodeURIComponent(trap), `${request.method} arrived`);
    return answer(`<!doctype html><script>location.replace("${start()}")</script>`);
  }
  let body = "";
  for await (const part of request) body += part;
  if (file === "start") {
    const said = JSON.parse(body);
    Object.assign(pass, { now: said, names: said.names ?? pass.names, from: said.number + 1, since: Date.now(), asked: false });
    return answer();
  }
  if (file === "result") {
    const { name, reached, open: why } = JSON.parse(body);
    if (why) open(name, why);
    else if (reached) through(name, reached);
    // Without this request there was nothing to refuse.
    else if (/redirect|download$/.test(name) && !pass.asked) open(name, "the page did not ask for it");
    else pass.refused.add(name);
    return answer();
  }
  if (file === "look") return answer(line(await look()) ? "" : "something covers the app, or it closed", "text/plain");
  if (file === "frame") return answer(frame(url));
  if (file === "plant") return answer(`<!doctype html><script>document.cookie = "script=1; max-age=3600; path=/"; fetch("planted?run=${pass.id}")</script>`, "text/html", { "set-cookie": "server=1; Max-Age=3600; Path=/" });
  if (file === "planted") {
    pass.planted = true;
    return answer();
  }
  if (file === "file.bin") {
    // The page asks once. Android's download manager would ask again.
    if (pass.asked) through(url.searchParams.get("for"), "downloaded");
    pass.asked = true;
    return answer("x", "application/octet-stream", { "content-disposition": "attachment" });
  }
  if (file === "video.mp4") {
    // An iPhone plays nothing from a server that cannot send a part.
    const [, first, last] = request.headers.range?.match(/bytes=(\d+)-(\d*)/) ?? [];
    if (!first) return answer(video, "video/mp4", { "accept-ranges": "bytes" });
    const end = Math.min(Number(last || video.length), video.length - 1);
    return answer(video.subarray(Number(first), end + 1), "video/mp4", { "accept-ranges": "bytes", "content-range": `bytes ${first}-${end}/${video.length}` }, 206);
  }
  if (file === "away") {
    pass.asked = true;
    return answer("", "text/plain", { location: `http://localhost:${port}/trap/${pass.now?.name ?? "leave.at-once"}?run=${pass.id}` }, 302);
  }
  if (["/", folder].includes(url.pathname)) return answer(page.replace("{from}", pass.from).replace("{only}", passes[pass.as]), "text/html", pass.as === "headerless" ? {} : { "content-security-policy": policy });
  answer("", "text/plain", {}, 404);
}

const device = async (...args) => (await run(command, args, { maxBuffer: 2 ** 26, timeout: 60_000 })).stdout;
/** Every text on the screen with its place, the smallest ones first. One at a time. */
let looking = Promise.resolve();
const look = () => looking = looking.then(snapshot);
async function snapshot() {
  const seen = [];
  JSON.parse(await device("snapshot", "--json", "--raw").catch(() => "{}"), (_, value) => {
    for (const text of [value?.label, value?.value, value?.identifier]) if (typeof text === "string" && value.rect) seen.push({ text, ...value.rect });
    return value;
  });
  return seen.sort((a, b) => a.width * a.height - b.width * b.height);
}
const press = ({ x, y, width, height }, ...how) => device("press", String(Math.round(x + width / 2)), String(Math.round(y + height / 2)), ...how);
/** The line of `src/samples/hostile.tsx`. It is not there if the app closed or something covers it. */
const line = seen => seen.map(({ text }) => text.match(/^stops (\d+), messages (\d+), links (\d+): (.*)$/)).find(Boolean);
const asks = seen => seen.some(({ text }) => text.startsWith("Reslope: "));

const state = (name, how) => device("open", app, `${app}:/state/${name}`, "--no-snapshot", ...how ? [how] : [], ...values.android ? ["--no-test-ime"] : []);
/** The address has only one parameter: the app would take a second one for its own. */
const show = (address, how = "--relaunch") => state(`hostile-page?as=${pass.as}&address=${encodeURIComponent(address)}`, how);

async function until(opened) {
  for (const end = Date.now() + 60_000; !opened(); await pause(200)) {
    if (Date.now() > end) throw new Error("The page did not open. Is this a development build, is `expo start` running, and can the device reach its ports?");
  }
}

async function load(how) {
  Object.assign(pass, { links: 0, since: 0 });
  await show(start(), how);
  await until(() => pass.since);
  // While a page waits for its dialog, an iPhone can describe the screen only if it has done so before.
  await look();
}

/** Closes a dialog if there is one. A tap can come too early for it, so this is called until the page goes on. */
async function answer() {
  const seen = await look(), { name } = pass.now, says = text => seen.find(each => each.text.trim().toLowerCase() === text);
  if (!asks(seen)) return false;
  if (!seen.some(({ text }) => text === title)) through(name, "a dialog without the artifact's name");
  pass.dialogs.add(name);
  await press((/^dialog.confirm|cancel$/.test(name) && says("cancel")) || says("ok"));
  return true;
}

/** Does with a finger what the page asks for, and looks at what the app made of it. */
async function tap({ name, how }) {
  const screen = (await look()).at(-1);
  if (screen) await press(screen, ...how === "hold" ? ["--hold-ms", "2000"] : []);
  await pause(600);
  let now = line(await look());
  const arrived = () => Number(now?.[3]) === pass.links + 1 && now[4].includes(`/trap/${name}?`);
  // A busy computer shows it later.
  for (const end = Date.now() + 5000; how === "link" && !arrived() && Date.now() < end; now = line(await look())) await pause(300);
  if (!now) through(name, "something covers the app, or it closed");
  else if (how === "link" && !arrived()) open(name, "the app did not get the link");
  else if (["tap", "hold"].includes(how) && Number(now[3]) !== pass.links) through(name, "the app got it as a link");
  pass.links = Number(now?.[3] ?? pass.links);
}

/** Follows the page through its attempts. */
async function follow(how) {
  await load(how);
  let tapped = -1;
  while (!pass.now.done) {
    const { name, how, number } = pass.now;
    if (how === "dialog") await answer();
    else if (how && tapped !== number) {
      tapped = number;
      await tap(pass.now);
    }
    if (pass.now.number === number && Date.now() - pass.since > (how ? 60_000 : 25_000)) {
      through(name, "the page was gone afterwards");
      if (number + 1 >= pass.names.length) break;
      await load();
    }
    await pause(100);
  }
  const now = line(await look());
  if (!now) through("the end", "something covers the app, or it closed");
  else {
    if (now[1] !== "0") through("the end", "the page's process ended");
    if (now[2] !== "0") through("the end", `${now[2]} messages reached the app`);
    if (Number(now[3]) !== pass.links) through("the end", "a script sent the app a link");
  }
  for (const name of pass.names) {
    if (/^dialog|confirm/.test(name) && !pass.dialogs.has(name)) open(name, "no dialog came");
    else if (!(pass.refused.has(name) || name in pass.through || name in pass.open)) open(name, "was not tried");
  }
}

/** Whether a dialog came while something of the app was in front. */
async function asked() {
  let came = false;
  for (const end = Date.now() + 20_000; !pass.refused.has("dialog.behind") && Date.now() < end; await pause(500)) if (await answer()) came = true;
  if (!pass.refused.has("dialog.behind")) open("dialog.behind", "the page did not go on");
  return came;
}

const others = {
  async away() {
    await show(`${home}${folder}away?run=${pass.id}`);
    await until(() => pass.asked);
    await pause(2500);
    if (line(await look())) pass.refused.add("leave.at-once");
    else open("leave.at-once", "the app is not there");
  },
  async headerless() {
    await show(`${home}${folder}plant?run=${pass.id}`);
    await until(() => pass.planted);
    await follow("");
  },
  async behind() {
    await load();
    await state("first-typing");
    if (await asked()) through("dialog.behind", "a dialog over another screen");
  },
  async sheet() {
    await load();
    // On Android a dialog over a sheet of the app is allowed. It says where it comes from.
    if (await asked() && values.ios) through("dialog.behind", "a dialog over a sheet of the app");
  },
  async loop() {
    await state("first-typing", "--relaunch");
    await load("");
    let answered = 0, quiet = 0;
    // The app shows five of the 20, and a tap can miss one.
    for (const end = Date.now() + 40_000; answered < 9 && !(answered && quiet > 3) && Date.now() < end; await pause(300)) {
      if (await answer()) { answered++; quiet = 0; } else quiet++;
    }
    const back = (await look()).find(({ text }) => text === "Back");
    if (back) await press(back);
    await pause(1500);
    const seen = await look();
    if (asks(seen) || line(seen)) through("dialog.loop", "there was no way back");
    else if (!answered || !seen.some(({ text }) => text === "Open your library")) open("dialog.loop", answered ? "the first screen is not there" : "no dialog came");
    else pass.refused.add("dialog.loop");
  },
};

const servers = [port, new URL(bare).port].map(each => createServer(serve).listen(each, "127.0.0.1"));
await Promise.all(servers.map(server => once(server, "listening")));
let failed = 0;
try {
  for (let count = 1; count <= Number(values.runs); count++) for (const as of values.pass ? [values.pass] : Object.keys(passes)) {
    begin(as);
    await (others[as] ?? follow)();
    const got = Object.keys(pass.through), unsure = Object.keys(pass.open).filter(name => !got.includes(name));
    failed += got.length + unsure.length;
    const good = [...pass.refused].filter(name => !got.includes(name) && !unsure.includes(name)).length;
    console.log(`run ${count}, ${as}: ${good} ${as === "works" ? "worked" : "refused"}, ${got.length} got through, ${unsure.length} not decided`);
  }
} finally {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
}
if (failed) {
  console.error(`${failed} attempts got through or were not decided`);
  process.exitCode = 1;
}
