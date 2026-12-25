// Takes pictures of sample states on running devices and puts them beside the prototype's. README.md has the command.
import { execFile } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

const app = "dev.reslope.app";
const modes = ["light", "dark"];
/** The prototype draws the phone with a frame, at two pixels per point. */
const prototype = { frame: 10, density: 2 };
const systems = {
  ios: { name: "iPhone", open: [], screenshot: ["--pixel-density", "3"] },
  // Without this a test keyboard that nobody sees replaces the real one.
  android: { name: "Android", open: ["--no-test-ime"], screenshot: [] },
};
const run = promisify(execFile);
const pause = ms => new Promise(done => setTimeout(done, ms));

/** The id on the screen that `src/samples/state.tsx` shows: the state's name, if it knows it, the width in points, and a
    button to press before the picture with what has to appear then. */
function sample(snapshot) {
  const id = snapshot.match(/sample-state:([\w-]*):([\d.]+):(?:([^">]+)>([^"]+))?/);
  return id && { state: id[1], width: Number(id[2]), button: id[3], item: id[4] };
}

async function tap(device, { state, button, item }) {
  let rect;
  // A page in a web view comes later than the app's own parts.
  for (const end = Date.now() + 10_000; !rect && Date.now() < end; await pause(300)) JSON.parse(await device("snapshot", "--json", "--raw"), (_, value) => {
    // The page around a button can have its name too, so the smallest one that is drawn is the button.
    if (value?.label === button && value.rect?.width > 0 && value.rect.height > 0 && !(rect?.width * rect?.height <= value.rect.width * value.rect.height)) rect = value.rect;
    return value;
  });
  if (!rect) throw new Error(`"${state}" has no button "${button}"`);
  await device("press", ...[rect.x + rect.width / 2, rect.y + rect.height / 2].map(at => String(Math.round(at))));
  // `wait` gets no answer while a page waits for its dialog.
  for (const end = Date.now() + 5000; !(await device("snapshot", "--json", "--raw")).includes(JSON.stringify(item)); await pause(300)) {
    if (Date.now() > end) throw new Error(`"${state}": a tap on "${button}" did not bring "${item}"`);
  }
  await pause(500);
}

async function shoot(system, command, states, out) {
  const { open, screenshot } = systems[system];
  const device = async (...args) => (await run(command, args, { maxBuffer: 2 ** 26 })).stdout;
  const widths = {};
  // A session that is already open keeps its keyboard.
  await device("close").catch(() => {});
  try {
    for (const mode of ["dark", "light"]) {
      await device("settings", "appearance", mode);
      for (const state of states) {
        await device("open", app, `${app}:/state/${state}`, "--relaunch", "--no-snapshot", ...open);
        let shown;
        for (const end = Date.now() + 30_000; ; await pause(300)) {
          shown = sample(await device("snapshot", "--json", "--raw").catch(() => ""));
          if (shown?.state === state) break;
          if (shown) throw new Error(`${system}: the app has no state "${state}". Its screen lists the ones it has.`);
          if (Date.now() > end) throw new Error(`${system}: "${state}" did not open. Is this a development build, and is \`expo start\` running?`);
        }
        await device("wait", "stable", "500", "5000");
        if (shown.button) await tap(device, shown);
        await device("screenshot", join(out, "app", `${state}-${mode}-${system}.png`), "--normalize-status-bar", ...screenshot);
        widths[state] = shown.width;
        console.log(`${system} ${mode} ${state}`);
      }
    }
  } finally {
    await device("settings", "appearance", "light");
  }
  return widths;
}

/** Width and height in a PNG's header. */
const size = async path => { const head = await readFile(path); return [head.readUInt32BE(16), head.readUInt32BE(20)]; };

/** The artifact in the states of the reader: a page with a button that asks something, and a link that leads nowhere. */
const asking = `<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 72px 20px; font: 16px/24px system-ui; } button { font: inherit; }</style>
<h1>Q3 revenue review</h1><p>Net revenue closed at $4.82M, 9% above plan.</p><button onclick="confirm('Remove this row from the plan?')">Remove row</button><p><a href="next.html">Next page</a></p>`;

/** Both pictures at the same scale: one CSS pixel is one point of the phone. */
async function pair(state, mode, system, points, { prototypes, out }) {
  const file = `${state}-${mode}-${system}.png`;
  const [width, height] = await size(join(out, "app", file));
  const ours = `<figure><img src="app/${file}" width="${points}" height="${height * points / width}" alt=""><figcaption>App</figcaption></figure>`;
  try { await copyFile(join(prototypes, file), join(out, "prototype", file)); } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return `${ours}<p>The prototype has no picture of this state for ${systems[system].name}.</p>`;
  }
  const [w, h] = await size(join(out, "prototype", file));
  const { frame, density } = prototype;
  return `${ours}<figure><div style="width:${w / density - 2 * frame}px;height:${h / density - 2 * frame}px"><img src="prototype/${file}" width="${w / density}" style="margin:-${frame}px" alt=""></div><figcaption>Prototype</figcaption></figure>`;
}

async function page(state, taken, folders) {
  const sections = [];
  for (const [system, widths] of taken) for (const mode of modes) {
    sections.push(`<section><h2>${systems[system].name}, ${mode}</h2>${await pair(state, mode, system, widths[state], folders)}</section>`);
  }
  const path = join(folders.out, `${state}.html`);
  await writeFile(path, `<!doctype html><meta charset="utf-8"><title>${state}</title>
<style>
  body { margin: 24px; background: #c9c9ce; color: #18181b; font: 15px/22px system-ui; }
  main { display: flex; flex-wrap: wrap; gap: 32px 56px; }
  section { display: grid; grid-template-columns: auto auto; align-items: start; gap: 0 16px; }
  h2 { grid-column: 1 / -1; margin: 0 0 8px; font-size: 17px; }
  figure { margin: 0; } figure div { overflow: hidden; } img { display: block; } figcaption { padding-top: 6px; }
</style>
<h1>${state}</h1><p>One point of the phone is one pixel here, for both.</p><main>${sections.join("\n")}</main>
`);
  return path;
}

const usage = "Usage: shots --out <folder> --prototype <folder> [--ios <agent-device>] [--android <agent-device>] <state...>";
const { values, positionals: states } = parseArgs({ allowPositionals: true, options: {
  out: { type: "string" }, prototype: { type: "string" }, ios: { type: "string" }, android: { type: "string" },
} });
const devices = Object.keys(systems).filter(system => values[system]);
if (!values.out || !values.prototype || !devices.length || !states.length) throw new Error(usage);
for (const state of states) if (!/^[a-z0-9-]+$/.test(state)) throw new Error(`"${state}" is not the name of a state`);
const folders = { out: resolve(values.out), prototypes: resolve(values.prototype) };
const repository = fileURLToPath(new URL("../../..", import.meta.url));
if (!relative(repository, folders.out).startsWith("..")) throw new Error("--out has to be a folder outside the repository");
for (const name of ["app", "prototype"]) await mkdir(join(folders.out, name), { recursive: true });
await readdir(folders.prototypes); // Stops here if the folder is mistyped.
// A run that fails leaves no page with old and new pictures.
for (const state of states) await rm(join(folders.out, `${state}.html`), { force: true });
const server = states.some(state => state.startsWith("reader-")) && createServer(({ url }, response) => response.writeHead(url.endsWith("/") ? 200 : 404, { "content-type": "text/html" }).end(url.endsWith("/dark/") ? `${asking}<style>html { background: #000; color: #fff; }</style>` : asking)).listen(47811, "127.0.0.1");
// Waits for both, so that a failure on one does not leave the other in dark mode.
const runs = await Promise.allSettled(devices.map(async system => [system, await shoot(system, values[system], states, folders.out)]));
if (server) { server.close(); server.closeAllConnections(); }
for (const { reason } of runs) if (reason) throw reason;
const taken = runs.map(({ value }) => value);
for (const state of states) console.log(await page(state, taken, folders));
