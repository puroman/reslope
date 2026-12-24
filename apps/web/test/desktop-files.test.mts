import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Files = Map<string, string>;
const output = fileURLToPath(new URL("../dist/desktop/", import.meta.url));
const files: Files = new Map(readdirSync(output, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name)).map(path => [path.slice(output.length), readFileSync(path, "utf8")]));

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
  // Where a person goes to connect a service.
  "https://accounts.google.com", "https://linear.app",
];
/** PostHog is also one of the services that an artifact can read from. These are the words of that connector, and nothing else may name it. */
const connectorWords = ["PostHog", "PostHog", "eu.posthog.com", "posthog", "posthog", "posthog", "posthog", "posthog", "us.posthog.com"];

function elements(node: DefaultTreeAdapterTypes.Node): DefaultTreeAdapterTypes.Element[] {
  return [..."tagName" in node ? [node] : [], ..."childNodes" in node ? node.childNodes.flatMap(elements) : []];
}

/** Why these files cannot be the interface of the desktop app. */
function problems(files: Files): string[] {
  const found: string[] = [];
  const shipped = (from: string, address: string) => address.startsWith("./") && files.has(join(dirname(from), address));
  // THIRD-PARTY.txt repeats the NOTICE of this repository, which also covers the web app.
  const words = [...files].flatMap(([name, text]) => name === "THIRD-PARTY.txt" ? [] : text.match(/[\w.@/-]*posthog[\w.@/-]*/gi) ?? []).sort();
  if (words.join() !== connectorWords.join()) found.push("posthog: " + words.join());

  for (const [name, text] of files) {
    if (!/\.(js|css|html)$/.test(name)) continue;
    for (const [address] of text.matchAll(/(?:https?|wss?):\/\/[^\s"'`<>\\),]*/gi)) {
      if (!knownAddresses.includes(address)) found.push(`${name}: address ${address}`);
    }
    for (const [address] of text.matchAll(/["'`(=]\/\/[\w-]+(?:\.[\w-]+)+/g)) found.push(`${name}: address ${address}`);
    if (/getElementById\(\s*["'`]web-state/.test(text)) found.push(`${name}: reads #web-state`);
    if (name.endsWith(".js")) for (const [, address] of text.matchAll(/\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
      if (!shipped(name, address)) found.push(`${name}: imports ${address}`);
    }
    if (name.endsWith(".css")) {
      for (const [, address] of text.matchAll(/url\(\s*["']?([^"')]+)/g)) {
        if (!address.startsWith("data:") && !shipped(name, address)) found.push(`${name}: url ${address}`);
      }
      if (/@import\b/.test(text)) found.push(`${name}: @import`);
    }
  }

  for (const element of elements(parse(files.get("index.html") ?? ""))) {
    if (element.tagName === "base" || element.tagName === "style") found.push(`index.html: <${element.tagName}>`);
    if (element.tagName === "script" && element.childNodes.length) found.push("index.html: inline script");
    for (const { name, value } of element.attrs) {
      if (/^on|^style$/.test(name)) found.push(`index.html: inline ${name}`);
      if (/^(src|href)$/.test(name) && !shipped("index.html", value)) found.push(`index.html: ${name} ${value}`);
    }
  }
  return found;
}

test("the shipped interface has no analytics, no inline script and no address outside its own files", () => {
  assert.deepEqual(problems(files), []);
});

test("the shipped interface is complete", () => {
  const names = [...files.keys()];
  for (const part of [/^index\.html$/, /^THIRD-PARTY\.txt$/, /InterVariable-[\w-]+\.woff2$/, /InterVariable-Italic-[\w-]+\.woff2$/,
    /full-emoji-picker-[\w-]+\.js$/, /text-writeback-[\w-]+\.js$/, /index-[\w-]+\.js$/, /index-[\w-]+\.css$/]) {
    assert.ok(names.some(name => part.test(name)), String(part));
  }
  const start = files.get(names.find(name => /index-[\w-]+\.js$/.test(name))!)!;
  assert.ok(start.includes("reslope:theme") && start.includes("__artifactPreviewLoads"), "the scripts of the web page's head are in the bundle");
});

const script = [...files.keys()].find(name => /index-[\w-]+\.js$/.test(name))!;
const styles = [...files.keys()].find(name => /index-[\w-]+\.css$/.test(name))!;
for (const [violation, file, plant] of [
  ["analytics", script, "posthog.init(key)"],
  ["an analytics host", script, "'us.i.posthog.com'"],
  ["a remote script", "index.html", '<script src="https://cdn.example.test/a.js"></script>'],
  ["a script of the server", "index.html", '<script src="/_web/assets/a.js"></script>'],
  ["a remote style", "index.html", '<link rel="stylesheet" href="//cdn.example.test/a.css">'],
  ["a remote font", styles, "@font-face{src:url(https://fonts.example.test/a.woff2)}"],
  ["a font of the server", styles, "@font-face{src:url(/_web/assets/a.woff2)}"],
  ["a remote image", script, "image.src=`https://images.example.test/a.png`"],
  ["a remote fetch", script, 'fetch("https://api.example.test/")'],
  ["a remote fetch without a protocol", script, 'fetch("//api.example.test/")'],
  ["a missing chunk", script, 'import("./gone.js")'],
  ["an inline script", "index.html", "<script>start()</script>"],
  ["an inline event handler", "index.html", '<p onclick="start()"></p>'],
  ["the page data of the web server", script, 'document.getElementById("web-state")'],
]) {
  test("the check notices " + violation, () => {
    assert.notDeepEqual(problems(new Map(files).set(file, files.get(file) + plant)), []);
  });
}
