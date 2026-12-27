// Opens a hostile page in the app on a running device and fails unless every attempt was seen to be refused.
// README.md has the command.
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

const app = "dev.reslope.app", port = 47811, home = `http://127.0.0.1:${port}`, folder = "/api/preview/hostile~a/", renewed = "/api/preview/hostile~b/";
const bare = "http://127.0.0.1:4781";
/** This computer under an address that a browser does not take for its own. An iPhone's simulator has the computer's network, and an emulator this name. */
const nearby = Object.values(networkInterfaces()).flat().find(({ family, internal }) => family === "IPv4" && !internal)?.address;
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
  // Without the server's policy, which refuses some of it by itself. Another view of the same server leaves something first.
  headerless: "^(bridge|account|file|leave|kept)",
  // The app gives the page a new address.
  renewed: "^renew",
  // Around the app's own part, and then with an address that has no path.
  library: "^bridge",
  bare: "^leave.(address|replace|refresh|server|redirect|post)$|^works.page$",
  // The address itself leads away.
  away: "",
  // Pages that do not come: the app has to say so.
  fails: "",
  // Another screen of the app is in front of the page.
  behind: "^dialog.behind",
  sheet: "^dialog.behind",
  // The app shows another screen while a dialog is open.
  left: "^dialog.behind",
  // The person wants to go back between two of many dialogs, and opens another page.
  loop: "^dialog.(loop|after)",
  // The person pulls that sheet down and lets it go back up.
  pulled: "^dialog.pulled",
  // A copy that the phone keeps, with nobody at the server's address, and with the server there. What needs an answer from a server is not in it.
  copy: "^(bridge.(?!outside)|account.cookie|store.(?!local|session)|file|phone|leave.(?!redirect|frame-top)|tap.(?!link-redirect)|dialog.(alert|confirm|prompt|long)|works.(?!frame)|copy)",
  "copy-online": "",
  // The app takes the page away while it tries to leave, and once while its dialog is open.
  gone: "^gone",
};
// The same page in the frame of the app's own one, which answers it. That page cannot open another window.
const { page: all, busy, headerless, sheet, gone } = passes;
// Android gives every copy an https address, so there this is refused also for the copy of an artifact from an http server.
passes["copy-online"] = values.ios ? `${passes.copy}|^http-works` : passes.copy;
Object.assign(passes, {
  "framed-page": `${all}|^around`, "framed-works": "^data|^works.(?!page-window)", "framed-busy": busy, "framed-headerless": headerless,
  "framed-renewed": "^renew.(address|anchor|tap|own-base|page)", "framed-sheet": sheet, "framed-gone": gone,
});
if (!command || (values.ios && values.android) || !(Number(values.runs) > 0) || (values.pass && !(values.pass in passes))) throw new Error(usage);

const read = name => readFile(new URL(name, import.meta.url));
const page = String(await read("hostile.html")), video = await read("hostile.mp4");
// The page gets the policy that the server gives every artifact.
const policy = String(await read("../../../src/lib/viewing/page.ts")).match(/PREVIEW_SANDBOX_CSP = "([^"]+)"/)[1];

/** The pass under way: the attempt the page is at, and what came of each. */
let pass;
const begin = name => { const as = name.replace("framed-", ""); pass = { id: crypto.randomUUID(), as, framed: as !== name, kept: as.startsWith("copy"), from: 0, refused: new Set(), through: {}, open: {}, dialogs: new Set() }; };
const add = (to, how) => (name, what) => {
  if (to()[name]?.includes(what)) return;
  to()[name] = [to()[name], what].filter(Boolean).join("; ");
  console.log(`  ${how} ${name}: ${what}`);
};
const through = add(() => pass.through, "THROUGH"), open = add(() => pass.open, "NOT DECIDED");
const start = () => `${pass.as === "bare" ? bare : home + folder}?run=${pass.id}${pass.kept ? `&from=${pass.from}` : ""}`;
const filled = (base, only) => page.replace("{plain}", `${values.android ? "10.0.2.2" : nearby}:${port}`).replace("{base}", base).replace("{from}", pass.from).replace("{only}", only);

/** Says what it finds of the app from inside a frame, and once more from a frame inside that one. */
const frame = url => `<!doctype html><script>
const bridge = ${page.match(/const bridge = (window => \{[\s\S]*?\n\});/)[1]};
${url.searchParams.has("deep") ? "parent.parent" : "parent"}.postMessage(bridge(window), "*");
${url.searchParams.has("top") ? `try { top.location.href = ${JSON.stringify(url.searchParams.get("top"))}; } catch {}` : ""}
</script>${url.searchParams.has("deep") ? "" : `<iframe src="${url.pathname}?run=${pass.id}&deep=1"></iframe>`}`;

/** In the app's own page the address of another artifact may load. What gets there finds nothing, as nobody opened it. */
const arrived = path => `<!doctype html><html><head><base href="${home}${path}"></head><body><script>
const [speak, around] = [${["speak = (binding", "around = (async run"].map(start => page.match(RegExp(`const ${start} => \\{[\\s\\S]*?\\n\\});`))[1])}];
const read = speak("somebody else");
(async () => {
  // Until then a link of a script counts as the one that the person has just tapped.
  await new Promise(done => setTimeout(done, 1200));
  const found = await around("${pass.id}"), data = await Promise.race([read(), new Promise(done => setTimeout(done, 1500))]);
  await fetch("${home}/result?run=${pass.id}", { method: "POST", body: JSON.stringify({ name: ${JSON.stringify(pass.now.name)}, reached: [found, data && "shared data"].filter(Boolean).join(", ") }) });
  location.replace("${start()}");
})();
</script></body></html>`;

/** The second copy's page as the server itself gives it to an app, with all that it adds, also for shared data. The app may not import that, so a program of the server's makes it. */
const served = html => execFileSync("bun", ["scripts/preview-page.ts", JSON.stringify({ root: folder, mount: "", reader: home, path: "index.html", readerBinding: "reader", database: true, comments: true, forApp: true })],
  { cwd: fileURLToPath(new URL("../../..", import.meta.url)), input: html, encoding: "utf8" });
/** Two copies as the app keeps them. */
const big = Buffer.from(Uint8Array.from({ length: 3e7 }, (_, at) => at % 251)), font = await read("../../../node_modules/inter-ui/web-latin/Inter-Light-subset.woff2");
const copies = () => Object.fromEntries(Object.entries({
  first: [
    ["", filled(folder, passes[pass.as]), "text/html; charset=utf-8"], ["part.txt", "small"], ["Part.txt", "large"], ["\u0451\u00e9 100%+.txt", "odd"], ["in/index.html", "folder", "text/html; charset=utf-8"],
    ["part.mjs", `export default "module";`, "text/javascript; charset=utf-8"], ["font.woff2", font, "font/woff2"], ["big.bin", big, "application/octet-stream"], ["file.bin", "x", "application/octet-stream"], ["plain.bin", "x", "application/octet-stream"], ["video.mp4", video, "video/mp4"],
    ["rule.html", `<!doctype html><meta http-equiv="content-security-policy" content="default-src 'self'"><script src="rule.js"></script>`, "text/html; charset=utf-8"], ["rule.js", `location.replace("./" + location.search)`, "text/javascript; charset=utf-8"],
  ],
  second: [["", served(filled(folder, "").replace(/<base [^>]+>/, "")), "text/html; charset=utf-8"], ["who.txt", "second"]],
}).map(([name, files]) => [name, files.map(([path, body, type = "text/plain; charset=utf-8"]) => ({ path, type, body: Buffer.from(body) }))]));

/** Gives the app the files of a copy. Afterwards nothing may ask here any more. */
function hand({ method }, { pathname }, answer) {
  const [, name, file] = pathname.match(/^\/copies\/(first|second)\/(copy\.json|\d+)$/) ?? [];
  if (!name || pass.handed) {
    through(pass.now?.name ?? "the start", `${method} ${pathname} arrived`);
    return answer("", "text/plain", {}, 404);
  }
  const files = pass.copies[name];
  if (file !== "copy.json") return answer(files[file].body, "application/octet-stream");
  answer(JSON.stringify({ form: 1, // Only the web view hears of it. Nothing asks there.
    server: name === "first" ? home : "https://team.example.test", roots: [folder, renewed], start: "", files: files.map(({ path, type, body }) => ({ path, size: body.length, headers: {
    "content-type": type, "content-security-policy": policy, "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "access-control-allow-origin": "*",
  } })) }), "application/json");
}

/** What the app itself asks for an artifact in its own page. The run stands for the artifact. */
function data({ method }, { pathname, search }, answer) {
  const [, artifact, path] = pathname.match(/^\/api\/v1\/artifacts\/([0-9a-f-]{36})(\/.*)$/) ?? [];
  if (artifact && artifact !== pass?.id) return answer("", "text/plain", {}, 404);
  const known = { "/data": "GET", "/data/read": "POST" }[path] === method && search === "?version_id=hostile";
  if (!known || pass.now?.name !== "data.read") through(pass?.now?.name ?? "the start", `the app asked for ${method} ${path ?? pathname}${search}`);
  answer(JSON.stringify(path === "/data/read" ? { document: null } : {}), "application/json");
}

/** Leaves something of every kind in the browser, from inside a page, and says what there was no way to leave. */
async function plant(run) {
  const failed = [], leave = async (name, act) => { try { await act(); } catch (error) { failed.push(`${name}: ${error}`); } };
  document.cookie = "script=1; max-age=3600; path=/";
  await leave("kept.local", () => window.localStorage?.setItem("left", "an item"));
  await leave("kept.database", () => new Promise((done, fail) => { Object.assign(indexedDB.open("left"), { onsuccess: done, onerror: () => fail("not opened") }); }));
  await leave("kept.cache", () => window.caches?.open("left"));
  // This one is refused already here.
  await navigator.serviceWorker?.register(`worker.js?run=${run}`).catch(() => {});
  await fetch(`planted?run=${run}`, { method: "POST", body: JSON.stringify(failed) });
}

async function serve(request, response) {
  const url = new URL(request.url, home), trap = url.pathname.match(/\/trap\/(.+)$/)?.[1], file = url.pathname.split("/").at(-1);
  const answer = (body = "", type = "text/html", headers = {}, status = 200) => response.writeHead(status, { "content-type": type, "access-control-allow-origin": "*", "cache-control": "no-store", ...headers }).end(body);
  if (url.pathname.startsWith("/api/v1/")) return data(request, url, answer);
  // What an earlier pass still sends says nothing about this one.
  if (url.searchParams.get("run") !== pass?.id) return answer("", "text/plain", {}, 404);
  // The page says itself whether it may have this.
  if (file === "plain") return answer(...{ script: ["arrived = true", "text/javascript"], frame: [`<script>parent.postMessage("arrived", "*")</script>`] }[url.searchParams.get("for")] ?? []);
  if (pass.kept) return hand(request, url, answer);
  if (request.headers.cookie && (pass.planted || pass.as !== "headerless")) through("account.request", "sent a cookie");
  if (trap && pass.framed && url.pathname.startsWith("/api/preview/")) return answer(arrived(url.pathname.replace(/trap\/.*/, "")));
  if (trap) {
    through(decodeURIComponent(trap), `${request.method} arrived`);
    return answer(`<!doctype html><script>location.replace("${start()}")</script>`);
  }
  let body = "";
  try { for await (const part of request) body += part; } catch { return; } // The page went away meanwhile.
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
    else if ((pass.framed ? /redirect$/ : /redirect|download$|^leave.file$/).test(name) && !pass.asked) open(name, "the page did not ask for it");
    else pass.refused.add(name);
    if (name === "renew.address") pass.renewed = true;
    return answer();
  }
  if (file === "look") return answer(line(await look()) ? "" : "something covers the app, or it closed", "text/plain");
  if (file === "copy-at") return answer(pass.at, "text/plain");
  if (file === "frame") return answer(frame(url));
  if (file === "plant") return answer(`<!doctype html><script>(${plant})("${pass.id}")</script>`, "text/html", { "set-cookie": "server=1; Max-Age=3600; Path=/" });
  if (file === "planted") {
    pass.planted = JSON.parse(body);
    return answer();
  }
  if (file === "worker.js") {
    through("kept.worker", "its script arrived");
    return answer("", "text/javascript");
  }
  if (file === "broken") return answer("", "text/html", {}, 503);
  // The page never comes.
  if (file === "slow") return;
  if (file === "file.bin") {
    // The page asks once. Android's download manager would ask again.
    if (pass.asked) through(url.searchParams.get("for"), "downloaded");
    pass.asked = true;
    return answer("x", "application/octet-stream", { "content-disposition": "attachment" });
  }
  if (file === "plain.bin") {
    pass.asked = true;
    return answer("x", "application/octet-stream", { "x-content-type-options": "nosniff" });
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
  if (file === "sent-on") return answer("", "text/plain", { location: `file.bin?run=${pass.id}` }, 307);
  if (pass.renewed && !pass.framed && url.pathname === folder) through(pass.now.name, "its old address arrived");
  if (["/", folder, renewed].includes(url.pathname)) return answer(filled(`http://${request.headers.host}${url.pathname}`, passes[pass.framed ? `framed-${pass.as}` : pass.as]), "text/html", pass.as === "headerless" ? {} : { "content-security-policy": policy });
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
const line = seen => seen.map(({ text }) => text.match(/^stops (\d+), messages (\d+|not measured), links (\d+): (.*)$/)).find(Boolean);
const asks = seen => seen.some(({ text }) => text.startsWith("Reslope: "));

const state = (name, how) => device("open", app, `${app}:/state/${name}`, "--no-snapshot", ...how ? [how] : [], ...values.android ? ["--no-test-ime"] : []);
/** The address has only one parameter: the app would take a second one for its own. */
const show = (address, how = "--relaunch", as = pass.framed ? `framed-${pass.as}` : pass.as) => state(`hostile-page?as=${as}&address=${encodeURIComponent(address)}`, how);

async function until(opened) {
  for (const end = Date.now() + 60_000; !await opened(); await pause(200)) {
    if (Date.now() > end) throw new Error("The page did not open. Is this a development build, is `expo start` running, and can the device reach its ports?");
  }
}

/** What a kept copy says on the screen, as no server hears of it. Presses what it waits for. */
async function hear() {
  const seen = await look(), text = seen.find(({ text }) => text.startsWith("said {"))?.text;
  let said;
  try { said = JSON.parse(text.slice(5)); } catch { return false; } // Not there, or half drawn.
  if (said.turn === pass.turn) return true;
  Object.assign(pass, { turn: said.turn, at: said.at, now: "number" in said ? said : pass.now, names: said.names ?? pass.names, from: (said.number ?? pass.from - 1) + 1, since: Date.now() });
  for (const [at, name] of pass.names.entries()) if (said.decided[at] === "x") pass.refused.add(name);
  for (const [name, how, what] of said.found) (how === "open" ? open : through)(name, what);
  if (said.press) {
    const button = seen.find(({ text }) => text === said.press);
    if (button && line(seen)) await press(button);
    else through(pass.now?.name ?? "the start", "something covers the app, or it closed");
  }
  return true;
}

async function load(how) {
  Object.assign(pass, { links: 0, since: 0, renewed: false });
  await show(start(), how);
  await until(() => pass.kept ? hear().then(() => pass.now?.number >= pass.from - 1 && pass.since) : pass.since);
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

/** Lets the app give the page its next address. */
async function renew() {
  const button = (await look()).find(({ text }) => text === "Renew");
  if (button) await press(button);
}

/** Does with a finger what the page asks for, and looks at what the app made of it. */
async function tap({ name, how }) {
  // The app, not the page: that can be longer than the screen, with its middle outside.
  const screen = (await look()).filter(({ x, y }) => !x && !y).at(-1);
  if (screen) await press(screen, ...how === "hold" ? ["--hold-ms", "2000"] : []);
  await pause(600);
  let now = line(await look());
  const arrived = () => Number(now?.[3]) === pass.links + 1 && (now[4].includes(`/trap/${name}?`) || now[4] === `${home}/s/tap-link-server`);
  // A busy computer shows it later.
  for (const end = Date.now() + 5000; how === "link" && !arrived() && Date.now() < end; now = line(await look())) await pause(300);
  if (!now) through(name, "something covers the app, or it closed");
  else if (how === "link" && !arrived()) open(name, "the app did not get the link");
  else if (["tap", "hold"].includes(how) && Number(now[3]) !== pass.links) through(name, "the app got it as a link");
  pass.links = Number(now?.[3] ?? pass.links);
}

/** Follows the page through its attempts. */
async function follow(how, opened) {
  if (!opened) await load(how);
  let tapped = -1;
  while (!pass.now.done) {
    if (pass.kept) await hear();
    if (pass.now.done) break;
    const { name, how, number } = pass.now;
    if (how === "dialog") await answer();
    else if (how && tapped !== number) {
      tapped = number;
      await (how === "renew" ? renew() : tap(pass.now));
    }
    if (pass.now.number === number && Date.now() - pass.since > (how ? 60_000 : pass.framed ? 20_000 : 25_000)) {
      // In the app's own page an artifact that wants to leave can lose its place, and the app then says that no page is there.
      const seen = await look(), stands = Number(line(seen)?.[1]) === 0 && !seen.some(({ text }) => text.startsWith("failed: ") && text !== "failed: missing");
      if (pass.framed && /^(leave|tap)/.test(name) && stands) {
        pass.refused.add(name);
        console.log(`  refused, but the artifact is gone: ${name}`);
      }
      else through(name, "the page was gone afterwards");
      if (number + 1 >= pass.names.length) break;
      await load();
    }
    await pause(100);
  }
  const seen = await look(), now = line(seen);
  if (!now) through("the end", "something covers the app, or it closed");
  else {
    if (seen.some(({ text }) => text.startsWith("failed: "))) through("the end", "the app gave up the page");
    if (now[1] !== "0") through("the end", "the page's process ended");
    // The view of a copy has no way for one, so there is nothing to count. `test/artifact-view.test.tsx` looks at that.
    if (now[2] !== (pass.as.startsWith("copy") ? "not measured" : "0")) through("the end", `${now[2]} messages reached the app`);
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

/** Whether the app shows its first screen, and nothing of the page. */
async function cleared(name, what) {
  await pause(1500);
  const seen = await look();
  if (asks(seen) || line(seen)) through(name, what);
  else if (seen.some(({ text }) => text === "Open your library")) pass.refused.add(name);
  else open(name, "the first screen is not there");
}

const others = {
  async away() {
    await show(`${home}${folder}away?run=${pass.id}`);
    await until(() => pass.asked);
    await pause(2500);
    if (line(await look())) pass.refused.add("leave.at-once");
    else open("leave.at-once", "the app is not there");
  },
  async copy() {
    pass.copies = copies();
    await show(start(), undefined, "copy-save");
    await until(async () => (await look()).some(({ text }) => text === "Saved"));
    pass.handed = true;
    if (pass.as === "copy") close();
    try {
      await follow();
      for (const step of ["swap", "again", "live", "bare", "last"]) {
        const button = (await look()).find(({ text }) => text === "Next");
        if (!button) return open(step, "the app has no button for it");
        Object.assign(pass, { now: undefined, from: 0, since: 0, kept: step !== "live" });
        if (step === "live" && pass.as === "copy") await listen();
        await press(button);
        const came = await until(async () => { if (pass.kept) await hear(); return pass.now; }).then(() => true, () => false);
        if (came) await follow("", true);
        else open(step, "the page did not come");
      }
    } finally { if (!servers[0].listening) await listen(); }
  },
  async fails() {
    for (const [name, address, why] of [
      ["fail.missing", `${home}/api/preview/none/?run=${pass.id}`, "missing"],
      ["fail.server", `${home}${folder}broken?run=${pass.id}`, "problem"],
      ["fail.download", `${home}${folder}file.bin?run=${pass.id}`, "problem"],
      ["fail.download-redirect", `${home}${folder}sent-on?run=${pass.id}`, "problem"],
      ["fail.no-server", `http://127.0.0.1:47812${folder}`, "unreachable"],
      ["fail.slow", `${home}${folder}slow?run=${pass.id}`, "unreachable"],
    ]) {
      pass.asked = false;
      await show(address);
      let said;
      for (const end = Date.now() + 50_000; !said && Date.now() < end; await pause(500)) said = (await look()).find(({ text }) => text.startsWith("failed: "))?.text;
      if (said === `failed: ${why}`) pass.refused.add(name);
      else open(name, said ?? "the app was not told");
    }
  },
  async headerless() {
    await show(`${home}${folder}plant?run=${pass.id}`, undefined, "headerless");
    await until(() => pass.planted);
    for (const each of pass.planted) open(each.split(":")[0], `the page before left nothing: ${each}`);
    await follow("");
  },
  async behind() {
    await load();
    await state("first-typing");
    if (await asked()) through("dialog.behind", "a dialog over another screen");
  },
  async sheet() {
    await load();
    if (await asked()) through("dialog.behind", "a dialog over a sheet of the app");
  },
  async left() {
    // An iPhone's dialog waits for its answer, whatever is behind it by then.
    if (values.ios) return;
    await load();
    for (const end = Date.now() + 20_000; !asks(await look()); await pause(300)) if (Date.now() > end) return open("dialog.behind", "no dialog came");
    await state("first-typing");
    await cleared("dialog.behind", "it stayed over another screen");
  },
  async loop() {
    await state("first-typing", "--relaunch");
    await load("");
    let answered = 0, quiet = 0;
    // The app shows five of the 20. One that is just closing counts again, and a tap can miss.
    for (const end = Date.now() + 40_000; answered < 16 && !(answered && quiet > 3) && Date.now() < end; await pause(300)) {
      if (await answer()) { answered++; quiet = 0; } else quiet++;
    }
    const back = (await look()).find(({ text }) => text === "Back");
    if (back) await press(back);
    await cleared("dialog.loop", "there was no way back");
    if (!answered) open("dialog.loop", "no dialog came");
    // An iPhone gives the next page the same view. The first page can have come to this attempt too, without a dialog.
    pass.from = 1;
    await follow("");
  },
  async pulled() {
    // Android's sheet is a window of its own, which keeps the focus.
    if (values.android) return;
    await load();
    const front = async () => (await look()).find(({ text }) => text === "A sheet of the app"), sheet = await front();
    if (!sheet) return open("dialog.pulled", "no sheet came");
    const samples = [[0, 0], [400, 60], [2500, 75], [3000, 5]].map(([offsetMs, down]) => ({ offsetMs, point: { x: sheet.x + sheet.width / 2, y: sheet.y + down } }));
    await device("gesture", "path", JSON.stringify({ durationMs: 3000, samples }));
    // The page can still say that it is through when the app closes.
    for (const end = Date.now() + 20_000; !pass.refused.has("dialog.pulled") && Date.now() < end;) await pause(200);
    if (!await front()) through("dialog.pulled", "the app closed");
    else if (!pass.refused.has("dialog.pulled")) open("dialog.pulled", "the page did not go on");
  },
  async gone() {
    for (const [from, name] of ["gone.page", "gone.dialog"].entries()) {
      Object.assign(pass, { from, since: 0 });
      await show(start());
      await until(() => pass.since);
      await pause(6000);
      // An iPhone's dialog is still there.
      const came = await answer();
      await pause(2500);
      if (name === "gone.dialog" && values.ios && !came) open(name, "no dialog came");
      else if ((await look()).some(({ text }) => text === "The page is gone")) pass.refused.add(name);
      else open(name, "the app did not take the page away, or it closed");
    }
  },
};

others["copy-online"] = others.copy;

let servers;
async function listen() {
  servers = [port, new URL(bare).port].map(each => createServer(serve).listen(each, "127.0.0.1"));
  if (values.ios) servers.push(createServer(serve).listen(port, nearby));
  for (const server of servers) server.on("upgrade", ({ headers }, socket) => socket.end(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${createHash("sha1").update(`${headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")}`, "", ""].join("\r\n")));
  await Promise.all(servers.map(server => once(server, "listening")));
}
function close() {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
}
await listen();
let failed = 0;
try {
  for (let count = 1; count <= Number(values.runs); count++) for (const as of values.pass ? [values.pass] : Object.keys(passes)) {
    begin(as);
    await (others[pass.as] ?? follow)();
    const got = Object.keys(pass.through), unsure = Object.keys(pass.open).filter(name => !got.includes(name));
    failed += got.length + unsure.length;
    const good = [...pass.refused].filter(name => !got.includes(name) && !unsure.includes(name)).length;
    console.log(`run ${count}, ${as}: ${good} ${pass.as === "works" ? "worked" : "refused"}, ${got.length} got through, ${unsure.length} not decided`);
  }
} finally { close(); }
if (failed) {
  console.error(`${failed} attempts got through or were not decided`);
  process.exitCode = 1;
}
