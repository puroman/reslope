// Takes pictures of sample states on running devices and puts them beside the prototype's. README.md has the command.
import { execFile } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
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

/** The id on the screen that `src/samples/state.tsx` shows: the state's name, if it knows it, the width in points and
    the name of a button to press first. */
function sample(snapshot) {
  const id = snapshot.match(/sample-state:([\w-]*):([\d.]+):([^"]*)/);
  return id && { state: id[1], width: Number(id[2]), tap: id[3] };
}

/** Everything on the screen that has a name, in order. */
function named(snapshot) {
  const found = [];
  JSON.parse(snapshot, (_, value) => {
    if (value?.label && value.rect) found.push(value);
    return value;
  });
  return found;
}

/** Presses the button with this name until something appears. The first tap after a start sometimes does nothing. */
async function tap(device, label) {
  const look = async () => named(await device("snapshot", "--json", "--raw"));
  for (let before = await look(), tries = 1; tries <= 3; tries++) {
    const button = before.find(thing => thing.label === label);
    if (!button) throw new Error(`Nothing on the screen is called "${label}"`);
    const { x, y, width, height } = button.rect;
    const at = [x + width / 2, y + height / 2].map(value => String(Math.round(value)));
    await device("press", ...at);
    await device("wait", "stable", "500", "5000");
    const after = await look();
    if (after.length > before.length) return;
    console.log(`Tap ${tries} on "${label}" at ${at} did nothing`);
    before = after;
  }
  throw new Error(`"${label}" does not open anything`);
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
        if (shown.tap) await tap(device, shown.tap);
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
// Waits for both, so that a failure on one does not leave the other in dark mode.
const runs = await Promise.allSettled(devices.map(async system => [system, await shoot(system, values[system], states, folders.out)]));
for (const { reason } of runs) if (reason) throw reason;
const taken = runs.map(({ value }) => value);
for (const state of states) console.log(await page(state, taken, folders));
