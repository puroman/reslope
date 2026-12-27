import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { Directory } from "expo-file-system";
import { Platform } from "react-native";
import { openCopy } from "../src/copy.ts";

const headers = (type: string, policy = "sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts") => ({
  "content-type": type, "content-security-policy": policy, "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "access-control-allow-origin": "*",
});
const page = headers("text/html; charset=utf-8"), picture = headers("image/svg+xml");
const good = {
  form: 1, server: "https://team.example.test", roots: ["/api/preview/report~a/", "/api/preview/report~b/"], start: "",
  files: [{ path: "", size: 5, headers: page }, { path: "docs/index.html", size: 5, headers: page }, { path: "a b/ё%.svg", size: 5, headers: picture }],
};
const folder = new Directory("documents", "copies", "1"), place = (name: string | number) => `documents/copies/1/${name}`;
const open = (index: unknown = good) => {
  phone.files.set(place("copy.json"), JSON.stringify(index));
  return openCopy(folder);
};
const system = Platform.OS;
afterEach(() => { Platform.OS = system; });
beforeEach(() => {
  phone.files.clear();
  for (const number of [0, 1, 2]) phone.files.set(place(number), "12345");
});

it("gives the web view each path with its file and headers, and a folder's own address as the server does", () => {
  const { kept, ...copy } = open()!;
  assert.deepEqual(copy, { folder: "file:///documents/copies/1/", server: good.server, path: "/api/preview/report~a/" });
  assert.deepEqual(JSON.parse(kept), {
    folder: "file:///documents/copies/1/", roots: good.roots,
    files: { "": [0, page], "docs/index.html": [1, page], docs: [1, page], "docs/": [1, page], "a b/ё%.svg": [2, picture] },
  });
});

it("has an iPhone load nothing without https in the copy of an artifact that came with it", () => {
  const policies = (index: object) => Object.values(JSON.parse(open(index)!.kept).files as Record<string, [number, typeof page]>).map(([, sent]) => sent["content-security-policy"]);
  const before = page["content-security-policy"];
  assert.deepEqual(new Set(policies(good)), new Set([before]));
  Platform.OS = "ios";
  assert.deepEqual(new Set(policies(good)), new Set([`${before}; upgrade-insecure-requests`]));
  assert.deepEqual(new Set(policies({ ...good, server: "http://team.example.test" })), new Set([before]));
});

it("begins with the listed page if the address itself leads there", () => {
  const files = [{ ...good.files[1]!, path: "docs/ü/index.html" }], { path, kept } = open({ ...good, start: files[0]!.path, files })!;
  assert.equal(path, "/api/preview/report~a/docs/%C3%BC/index.html");
  assert.deepEqual(Object.keys(JSON.parse(kept).files), ["docs/ü/index.html", "docs/ü", "docs/ü/", ""]);
});

it("takes the policy also with the hosts of a package, without downloads", () => {
  for (const policy of ["sandbox allow-forms allow-modals allow-popups allow-scripts", `${page["content-security-policy"]}; connect-src 'self' https://api.example.test wss://live.example.test:8443`]) assert.ok(open({ ...good, files: [{ ...good.files[0]!, headers: headers("text/html; charset=utf-8", policy) }] }), policy);
});

it("is a PDF only by its name and its type together, and with nothing beside it", () => {
  const document = (path: string, type: string, ...more: object[]) => open({ ...good, start: path, files: [{ path, size: 5, headers: headers(type) }, ...more] });
  const { path, kept } = document("original/A plan.pdf", "application/pdf")!, { pdf, files } = JSON.parse(kept);
  assert.deepEqual([path, pdf, files[""]], ["/api/preview/report~a/original/A%20plan.pdf", "Page {n} of {count}", [0, headers("application/pdf")]]);
  assert.equal(JSON.parse(open()!.kept).pdf, undefined);
  for (const [name, type] of [["x.pdf", "text/html; charset=utf-8"], ["x.PDF", "application/octet-stream"], ["index.html", "application/pdf"], ["", "application/pdf"]] as const) assert.equal(document(name, type), undefined, `${name} ${type}`);
  assert.equal(document("x.pdf", "application/pdf", good.files[1]!), undefined);
});

it("opens nothing if one thing in it is odd", () => {
  const file = (change: object) => ({ ...good, files: [good.files[0], { ...good.files[1], ...change }] }), policy = (text: string) => file({ headers: headers("text/html", text) });
  const { "referrer-policy": _, ...four } = page;
  for (const [what, index] of Object.entries({
    "another form": { ...good, form: 2 }, "a field more": { ...good, more: 1 }, "no server": { ...good, server: "file:///x" },
    "no root": { ...good, roots: [] }, "a root elsewhere": { ...good, roots: ["/s/report/"] }, "a root that ends early": { ...good, roots: ["/api/preview/a"] }, "a root with a way up": { ...good, roots: ["/../api/preview/%2e%2e/"] },
    "no such start": { ...good, start: "none.html" }, "no file": { ...good, files: [], start: "" }, "the same path twice": { ...good, files: [good.files[0], good.files[0]] },
    "a way up": file({ path: "../x" }), "a path from the top": file({ path: "/x" }), "a folder": file({ path: "docs/" }), "another way to write it": file({ path: "e\u0308" }), "a size that is none": file({ size: -1 }),
    "no header": file({ headers: four }), "one header more": file({ headers: { ...page, "set-cookie": "a=b" } }), "another origin": file({ headers: { ...page, "access-control-allow-origin": "null" } }), "two lines in one": file({ headers: headers("text/html\r\nset-cookie: a") }),
    "no policy": policy(""), "a page with an origin": policy("sandbox allow-same-origin allow-forms allow-modals allow-popups allow-scripts"), "one word more": policy(`${page["content-security-policy"]} allow-top-navigation`), "a second policy": policy(`${page["content-security-policy"]}, default-src *`), "another rule": policy(`${page["content-security-policy"]}; connect-src *; script-src *`),
  })) assert.equal(open(index), undefined, what);
});

it("opens nothing that is not whole", () => {
  assert.equal(openCopy(folder), undefined);
  phone.files.set(place(1), "123");
  assert.equal(open(), undefined);
  phone.files.delete(place(1));
  assert.equal(open(), undefined);
  phone.files.set(place("copy.json"), JSON.stringify(good).slice(0, 50));
  assert.equal(openCopy(folder), undefined);
});
