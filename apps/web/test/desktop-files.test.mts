/* An early warning about the files of the desktop interface. What the page may request is enforced by the request filter of the
   desktop app, and test/migration/desktop/interface.test.mts watches the requests of every page. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const output = fileURLToPath(new URL("../dist/desktop/", import.meta.url));
const names = readdirSync(output, { recursive: true, encoding: "utf8" });

/** Every absolute address in the code. None is requested: read how a new one is used before you add it. */
const knownAddresses = [
  // Names of XML, HTML and JSON formats.
  "http://json-schema.org/draft-04/schema#", "http://json-schema.org/draft-07/schema#", "https://json-schema.org/draft/2020-12/schema",
  "http://www.ibm.com/data/dtd/v11/ibmxhtml1-transitional.dtd", "http://www.w3.org/1998/Math/MathML", "http://www.w3.org/1999/xhtml",
  "http://www.w3.org/1999/xlink", "http://www.w3.org/2000/svg", "http://www.w3.org/2000/xmlns/", "http://www.w3.org/XML/1998/namespace",
  // Links in the messages of libraries.
  "https://base-ui.com/production-error", "https://github.com/markedjs/marked.", "https://github.com/ungap/url-search-params.",
  "https://react.dev/errors/", "https://reactrouter.com/en/main/routers/picking-a-router.", "https://tailwindcss.com",
  // Bases for reading a relative address, and beginnings of an address that a person typed.
  "http://", "http://[${e}]", "http://local", "http://localhost", "https://preview.invalid",
  // Where a person reads about administration.
  "https://github.com/puroman/reslope/blob/main/docs/CLI-ADMIN.md",
  // Where a person goes to connect a service.
  "https://accounts.google.com", "https://linear.app",
];

test("the shipped code has no unknown absolute address", () => {
  const code = names.filter(name => /\.\w+$/.test(name) && !/\.woff2$|^(licenses\.json|THIRD-PARTY\.txt)$/.test(name));
  assert.ok(code.includes("index.html") && code.length > 3);
  assert.deepEqual(code.flatMap(name => (readFileSync(output + name, "utf8").match(/https?:\/\/[^\s"'`<>\\),]*/gi) ?? [])
    .filter(address => !knownAddresses.includes(address)).map(address => name + ": " + address)), []);
});

test("the fonts, the lazy scripts and the licences are shipped", () => {
  for (const part of ["InterVariable-", "InterVariable-Italic-", "full-emoji-picker-"]) {
    assert.ok(names.some(name => name.startsWith("assets/" + part)), part);
  }
  assert.ok(names.includes("THIRD-PARTY.txt"));
});

test("the shortcut icons are local 512px PNGs", () => {
  for (const icon of ["reslope", "blue", "green"]) {
    const png = readFileSync(output + "assets/shortcut-" + icon + "-512.png");
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.equal(png.readUInt32BE(16), 512);
    assert.equal(png.readUInt32BE(20), 512);
  }
});

test("no module of the build belongs to analytics", async () => {
  const modules: string[] = [];
  await build({
    configFile: fileURLToPath(new URL("../vite.desktop.config.ts", import.meta.url)), logLevel: "error", build: { write: false },
    plugins: [{ name: "list-modules", buildEnd() { modules.push(...this.getModuleIds()); } }],
  });
  assert.ok(modules.some(id => id.endsWith("/apps/web/src/desktop/browser-analytics.tsx")), "the list has the build's modules");
  assert.deepEqual(modules.filter(id => /\/node_modules\/(posthog-js|@posthog)\/|\/apps\/web\/src\/browser-analytics\.tsx$|\/packages\/ui\/analytics\//.test(id)), []);
});
