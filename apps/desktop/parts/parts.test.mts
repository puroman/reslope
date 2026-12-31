/** Checks the folder that pack.mjs has made for this computer: `bun run --cwd apps/desktop parts` makes it and runs this. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { after, it } from "node:test";
import { zipSync } from "fflate";
import sharp from "sharp";
import { startPostgres } from "../postgres/start.mts";
import { check, list } from "./files.mjs";

const line = "BT /F 24 Tf 20 100 Td (High water at noon) Tj ET";
/** One page. PDF.js finds the objects without a table of them. */
const pdfPage = `%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Count 1 /Kids [3 0 R]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources <</Font <</F <</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>>>>>>> endobj
4 0 obj <</Length ${line.length}>> stream
${line}
endstream endobj
trailer <</Root 1 0 R>>
%%EOF
`;
const root = resolve(import.meta.dirname, "../../..");
// Far from the checkout, in a folder with a space, as the app can lie in one. Not in TMPDIR, which can be too long for a socket.
const temporary = mkdtempSync("/tmp/reslope-parts-"), folder = join(temporary, "The App/local"), server = join(folder, "server");
after(() => rmSync(temporary, { recursive: true, force: true }));
// Or those of an app that is there already.
cpSync(process.env.RESLOPE_PARTS ?? join(import.meta.dirname, "dist/local"), folder, { recursive: true });

it("holds what the list says, with all licences", () => {
  assert.deepEqual(check(folder, root), []);
  const licences = readFileSync(join(folder, "LICENSES.txt"), "utf8");
  for (const part of ["MIT License", "Bun statically links JavaScriptCore", "GNU LESSER GENERAL PUBLIC LICENSE\n                       Version 2.1", "GNU LESSER GENERAL PUBLIC LICENSE\n                       Version 3",
    "GNU GENERAL PUBLIC LICENSE\n                       Version 3", "libvips", "PostgreSQL Global Development Group", "Unicode, Inc.", "SIL OPEN FONT LICENSE", "PDF.js: wasm/LICENSE_OPENJPEG", "hono@", "graphql@", "emoji-regex@", "emoji-picker-react@", "sharp@", "pdfjs-dist@", "react@",
    // The texts of what is linked into Bun and libvips, and where the sources of the parts under the LGPL are.
    "oven-sh/WebKit/archive/", "BoringSSL", "The FreeType Project LICENSE", "HarfBuzz", "Mozilla Public License Version 2.0", "cssparser 0.",
    ...process.platform === "linux" ? ["libarchive", "Jean-loup Gailly", "Julian R Seward", "liblzma"] : []]) assert.ok(licences.includes(part), part);
});

it("notices a hidden or a renamed file, one too many, a lost one, a grown one, another processor and a library from elsewhere", () => {
  const reader = join(folder, "bin/reader"), extra = join(folder, "server/extra.txt"), kept = join(temporary, "reader");
  const faults = (change: () => void) => {
    renameSync(reader, kept);
    cpSync(kept, reader);
    try { change(); return check(folder, root); } finally { rmSync(reader, { force: true }); rmSync(extra, { force: true }); renameSync(kept, reader); }
  };
  assert.deepEqual(faults(() => {}), []);
  assert.deepEqual(faults(() => writeFileSync(extra, "")), ["server/extra.txt: not in the list"]);
  const hidden = join(folder, "server/app/client/.env"), guide = join(folder, "server/src/content/agent-guide.md"), renamed = join(folder, "server/src/content/guide.md");
  writeFileSync(hidden, "");
  assert.deepEqual(check(folder, root), ["server/app/client/.env: a hidden file"]);
  rmSync(hidden);
  renameSync(guide, renamed);
  assert.deepEqual(check(folder, root), ["server/src/content/guide.md: not in the list", "server/src/content/agent-guide.md: 0 files, not 1"]);
  renameSync(renamed, guide);
  assert.deepEqual(faults(() => rmSync(reader)), ["bin/reader: 0 files, not 1"]);
  assert.match(faults(() => appendFileSync(reader, Buffer.alloc(1_600_000))).join(), /^bin\/reader: \d+ kB, more than 1500/);
  assert.deepEqual(faults(() => writeFileSync(reader, "made in " + root + "/")), ["bin/reader: has the path of the checkout in it"]);
  // Only the processor in the first bytes is another: that of the 64-bit PowerPC, which neither system has.
  assert.deepEqual(faults(() => {
    const bytes = readFileSync(reader), elf = bytes[0] === 0x7f;
    if (elf) bytes.writeUInt16LE(21, 18); else bytes.writeUInt32LE(0x01000012, 4);
    writeFileSync(reader, bytes);
  }), ["bin/reader: for another processor"]);
  const library = process.platform === "darwin" ? "other.dylib" : "libother.so", at = join(temporary, library);
  writeFileSync(join(temporary, "a.c"), "int other(void) { return 0; }");
  writeFileSync(join(temporary, "b.c"), "int other(void); int main(void) { return other(); }");
  execFileSync("cc", ["-shared", "-o", at, join(temporary, "a.c")]);
  const elsewhere = faults(() => execFileSync("cc", ["-o", reader, join(temporary, "b.c"), at, "-Wl,-rpath," + temporary]));
  assert.ok(elsewhere.some(fault => fault.startsWith("bin/reader: uses ") && fault.includes(library)), elsewhere.join("\n"));
  assert.ok(elsewhere.includes("bin/reader: looks for libraries in " + temporary), elsewhere.join("\n"));
});

it("reads every kind of archive", () => {
  const fixtures = join(root, "test/fixtures/archives"), page = join(temporary, "page");
  mkdirSync(page);
  writeFileSync(join(page, "index.html"), "<h1>Packed</h1>");
  execFileSync("tar", ["czf", join(temporary, "page.tar.gz"), "-C", page, "index.html"]);
  writeFileSync(join(temporary, "page.zip"), zipSync({ "index.html": Buffer.from("<h1>Packed</h1>") }));
  for (const [file, format, text] of [[join(temporary, "page.zip"), "zip", "<h1>Packed</h1>"], [join(temporary, "page.tar.gz"), "tar.gz", "<h1>Packed</h1>"],
    [join(fixtures, "acceptance.7z"), "7z", "7z acceptance"], [join(fixtures, "test_read_format_rar5_stored.rar"), "rar", "hello libarchive test"]])
    assert.ok(execFileSync(join(folder, "bin/reader"), [file, "10", "100000", "100000", format], { env: {}, encoding: "latin1" }).includes(text), format);
});

it("runs the server with nothing but the folder", async () => {
  const before = list(folder), database = await startPostgres(join(folder, "postgres"), join(temporary, "The App/data"), join(temporary, "s"));
  const child = spawn(join(folder, "bin/bun"), ["app/local/local-server.mjs"], {
    cwd: server, stdio: ["pipe", "pipe", "pipe", "pipe"],
    env: { RESLOPE_DATABASE_URL: database.url, RESLOPE_DATA_DIR: join(temporary, "The App/library"), RESLOPE_ARCHIVE_READER: "../bin/reader" },
  });
  let log = "";
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", text => { log += text; });
  const ended = once(child, "exit");
  try {
    const [line] = await Promise.race([once(createInterface({ input: child.stdio[3] as Readable }), "line"), ended.then(() => assert.fail(log))]);
    const { url, proof } = JSON.parse(line) as { url: string; proof: string };
    const session = await fetch(url + "/api/v1/auth/local-session", { method: "POST", headers: { authorization: "Bearer " + proof } });
    const headers = { cookie: session.headers.get("set-cookie")!.split(";")[0], origin: url };
    async function ask(path: string, status = 200, init: RequestInit = {}) {
      const answer = await fetch(url + path, { ...init, headers: { ...headers, ...init.headers } });
      assert.equal(answer.status, status, `${path}: ${answer.status === status ? "" : await answer.text()}\n${log}`);
      return answer;
    }
    const post = async (path: string, body: object, status = 200) =>
      await (await ask(path, status, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Record<string, string>;
    const publish = async (path: string, mode: string, file: File) => {
      const form = new FormData();
      form.set("mode", mode);
      form.set("file", file);
      return await (await ask(path, 200, { method: "POST", body: form })).json() as Record<string, string>;
    };

    // The library with its scripts and styles, and each file that the server reads from its folder.
    const home = await (await ask("/")).text(), assets = [...new Set(home.match(/\/_web\/[^"' )]+\.(?:js|css)/g))];
    assert.ok(assets.length >= 2, home.slice(0, 500));
    for (const path of [...assets, "/for-agents", "/for-agents.md", "/for-agents/guide.md", "/for-agents/skill.zip", "/AGENTS.md", "/llms.txt", "/vendor/pdfjs/pdf.min.mjs", "/vendor/pdfjs/wasm/openjpeg.wasm"])
      assert.ok((await (await ask(path)).arrayBuffer()).byteLength > 100, path);

    const page = await post("/api/v1/artifacts", { mode: "paste", title: "Tide table", html: "<h1>Low water</h1>" });
    assert.match(await (await ask("/")).text(), /Tide table/);
    await ask("/s/" + page.slug);

    // The server draws the icon of an artifact with the parts of sharp in the folder.
    const drawn = await post("/api/v1/artifacts", { mode: "folder", title: "Harbour", files: [{ path: "index.html", content: "<h1>Harbour</h1>" }, { path: "reslope.json", content: `{"icon":"icon.svg"}` },
      { path: "icon.svg", content: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>` }] });
    const icon = sharp(await (await ask(`/api/icons/${drawn.slug}?v=${drawn.versionId}`)).arrayBuffer());
    assert.deepEqual([(await icon.metadata()).width, [...(await icon.raw().toBuffer()).subarray(0, 3)]], [128, [255, 0, 0]]);

    // A ZIP goes through the archive reader, in a process of its own.
    const { versionId } = await post("/api/v1/uploads", { title: "Harbour", package: { source: "archive", name: "harbour.zip" } }, 201);
    await ask(`/api/v1/uploads/${versionId}/files/original`, 200, { method: "PUT", body: zipSync({ "index.html": Buffer.from("<h1>Harbour lights</h1>"), "a/b.txt": Buffer.from("b") }) });
    await post("/api/v1/publications", { title: "Harbour", upload_id: versionId }, 202);
    let job: { status: string; result?: { slug: string } };
    for (const end = Date.now() + 20_000; (job = await (await ask("/api/v1/uploads/" + versionId)).json()).status !== "completed"; await Bun.sleep(50)) assert.ok(job.status !== "failed" && Date.now() < end, JSON.stringify(job) + log);
    assert.match(await (await ask(`/api/v1/artifacts/${job.result!.slug}/text`)).text(), /Harbour lights/);

    const pdf = await publish("/api/v1/artifacts", "file", new File([pdfPage], "pages.pdf", { type: "application/pdf" }));
    assert.match(await (await ask(`/api/v1/artifacts/${pdf.slug}/text`)).text(), /High water at noon/);

    // Noise, small as WebP, is too large as the PNG that the server keeps, so it makes the picture smaller.
    const noise = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: "#888", noise: { type: "gaussian", mean: 128, sigma: 40 } } }).webp({ quality: 40 }).toBuffer();
    const { site } = await (await ask("/api/v1/artifacts/" + page.slug)).json() as { site: { id: string } }, form = new FormData();
    form.set("file", new File([new Uint8Array(noise)], "noise.webp", { type: "image/webp" }));
    form.set("scope", JSON.stringify({ siteId: site.id, versionId: page.versionId, entry: { kind: "main" } }));
    const picture = await (await ask(`/api/v1/artifacts/${page.slug}/comments/attachments`, 201, { method: "POST", body: form })).json() as { width: number; height: number };
    assert.ok(picture.width < 2400 && Math.abs(picture.width / picture.height - 1.5) < 0.01, JSON.stringify(picture));

    child.kill("SIGTERM");
    assert.deepEqual(await ended, [0, null], log);
  } finally {
    child.kill("SIGKILL");
    await database.stop();
  }
  assert.deepEqual(list(folder), before, "Nothing writes into the folder");
});
