// Entry point of both throwaway apps. ShipIt opens the second one without the runner's arguments, environment or IPC.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { app, autoUpdater, BaseWindow, safeStorage } from "electron";
import { secretFiles } from "../../src/secrets";

const { work, name, first } = JSON.parse(readFileSync(join(import.meta.dirname, "test.json")));
const profile = join(work, "profile"), version = app.getVersion();
app.setActivationPolicy("prohibited");
app.focus = () => {};
app.commandLine.appendSwitch("use-mock-keychain");
// No cookie key in these builds either (see updates.mts). Only synthetic sign-ins go through the real file store.
safeStorage.isEncryptionAvailable = () => true;
safeStorage.encryptString = text => Buffer.from("fixture:" + text);
safeStorage.decryptString = bytes => {
  assert.ok(bytes.toString().startsWith("fixture:"));
  return bytes.toString().slice(8);
};
if (app.getName() !== name || !/^UpdateTest[a-f0-9]+$/.test(name) || realpathSync(profile) !== profile) process.exit(1);
for (const path of ["userData", "sessionData"]) {
  app.setPath(path, profile);
  assert.equal(app.getPath(path), profile);
}
process.env.XDG_RUNTIME_DIR = work;
const report = data => appendFileSync(join(work, "events"), JSON.stringify({ version, pid: process.pid, ...data }) + "\n");
const action = readFileSync(join(work, "action"), "utf8");
report({ started: process.execPath, installed: app.isInApplicationsFolder() });
const views = [];
app.on("web-contents-created", (_, contents) => {
  if (!views.length) {
    const window = BaseWindow.getAllWindows()[0];
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
  }
  views.push(contents);
});
app.on("quit", () => report({ quit: true }));
// loadUpdate clears previous listeners. Observe the native error after it subscribes.
const observe = setInterval(() => {
  if (!autoUpdater.listenerCount("error")) return;
  clearInterval(observe);
  autoUpdater.on("error", error => report({ refused: error.message }));
}, 10);

async function until(read) {
  for (let end = Date.now() + 45000; ; await pause(50)) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw Error("Timed out: " + read);
  }
}

async function check() {
  const own = code => views[0].executeJavaScript(code);
  await until(() => views[0]?.getURL().endsWith("/app/index.html") && !views[0].isLoading());
  await own('window.reslope.open("this-computer")');
  const library = await until(() => views.find(view => view.getURL().includes(".reslope.localhost:") && !view.isLoading()));
  const here = (path, body) => library.executeJavaScript(`fetch("/api/v1/artifacts${path}", ${JSON.stringify(body ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  } : {})}).then(async response => { if (!response.ok) throw Error(response.status); return response.json() })`);
  const saved = join(profile, "artifact.json"), secrets = secretFiles(join(profile, "sign-ins"));
  const fixture = { baseUrl: "https://example.test", tokens: { accessToken: "synthetic" } };
  if (!existsSync(saved)) {
    assert.equal(version, first);
    await secrets.write("fixture", fixture);
    const { slug } = await here("", { mode: "paste", title: "Before the update", html: "<p>Keep me</p>" });
    writeFileSync(saved, JSON.stringify({ slug, id: (await here("/" + slug + "/versions")).versions[0].id }));
  }
  const { slug, id } = JSON.parse(readFileSync(saved));
  assert.ok(id);
  assert.equal((await here("/" + slug + "/versions")).versions[0].id, id);
  assert.deepEqual(await secrets.read("fixture"), fixture);
  const updates = await until(async () => {
    const { updates, here } = await own("window.reslope.state()");
    return here.is === "running" && !["looking", "loading"].includes(updates.is) && updates;
  });
  report({ updates, library: true, signIn: true });
  if (action === "offline") await own("window.reslope.lookByItself(false)");
  if (action === "restart" && version === first && updates.is === "ready") {
    await own('document.querySelector("#news").click()');
    await until(() => own('document.querySelector("#update")?.innerText === "Restart to update"'));
    await own('document.querySelector("#update").click()');
  } else app.quit();
}

await import(join(import.meta.dirname, "dist/main.js"));
check().catch(error => { report({ failure: String(error.stack) }); app.quit(); });
