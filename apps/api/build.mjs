import { resolve } from "node:path";

const workspace = import.meta.dirname;
const { dependencies } = await Bun.file(resolve(workspace, "package.json")).json();
const external = Object.keys(dependencies).filter(name => !name.startsWith("@reslope/"));

// Bun maps stack traces from its own bundles back to the source files.
const result = await Bun.build({
  entrypoints: [resolve(workspace, "src/server.ts"), resolve(workspace, "src/local.ts"), resolve(workspace, "src/reslope-server.ts"), resolve(workspace, "../../packages/sites/src/worker.ts")],
  outdir: resolve(workspace, "dist"),
  naming: "[name].mjs",
  target: "bun",
  sourcemap: "linked",
  metafile: true,
  plugins: [{
    name: "inline-page-css",
    setup(bundle) {
      bundle.onResolve({ filter: /\.css\?raw$/ }, args => ({
        path: resolve(args.importer, "..", args.path.slice(0, -4)),
        namespace: "inline-page-css",
      }));
      bundle.onLoad({ filter: /.*/, namespace: "inline-page-css" }, async args => ({
        contents: await Bun.file(args.path).text(),
        loader: "text",
      }));
    },
  }],
  external,
});

// The notices of the images and of the desktop app list the declared packages, so none may come in without a word.
// The one exception is a table of names, with its terms in licenses/emoji-picker-react.txt. The package itself has 40 MB.
for (const path of Object.keys(result.metafile.inputs)) {
  if (path.includes("node_modules/") && !path.endsWith("node_modules/emoji-picker-react/src/data/emojis.json")) throw new Error(`Undeclared API package in the bundle: ${path}`);
}
for (const { imports } of Object.values(result.metafile.outputs)) {
  for (const { path, external: outside } of imports) {
    const dependency = path.split("/").slice(0, path.startsWith("@") ? 2 : 1).join("/");
    if (outside && !/^(?:node|bun):/.test(path) && !external.includes(dependency)) {
      throw new Error(`Undeclared API runtime dependency: ${path}`);
    }
  }
}
