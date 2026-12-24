// Electron's package exports the path of its program and downloads it on first use.
import electron from "electron";
import { build } from "./build.mjs";

await build();
const app = Bun.spawn([String(electron), import.meta.dirname, ...process.argv.slice(2)], { stdio: ["inherit", "inherit", "inherit"] });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill(signal));
process.exitCode = await app.exited;
