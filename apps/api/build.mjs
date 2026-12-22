import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const workspace = import.meta.dirname;
const { dependencies } = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));

const result = await build({
  absWorkingDir: workspace,
  entryPoints: ["src/server.ts"],
  outfile: "dist/server.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
  metafile: true,
  plugins: [{
    name: "inline-page-css",
    setup(bundle) {
      bundle.onResolve({ filter: /\.css\?raw$/ }, args => ({
        path: resolve(args.resolveDir, args.path.slice(0, -4)),
        namespace: "inline-page-css",
      }));
      bundle.onLoad({ filter: /.*/, namespace: "inline-page-css" }, async args => ({
        contents: await readFile(args.path, "utf8"),
        loader: "text",
      }));
    },
  }],
  external: Object.keys(dependencies).filter(name => !name.startsWith("@reslope/")),
});

for (const { imports } of Object.values(result.metafile.outputs)) {
  for (const entry of imports) {
    const [first, second] = entry.path.split("/");
    const dependency = first.startsWith("@") ? `${first}/${second}` : first;
    if (entry.external && !entry.path.startsWith("node:") && (!(dependency in dependencies) || dependency.startsWith("@reslope/"))) {
      throw new Error(`Undeclared API runtime dependency: ${entry.path}`);
    }
  }
}
