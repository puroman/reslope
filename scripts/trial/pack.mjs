// Trial: puts all that "This Mac" needs into one folder. bun scripts/trial/pack.mjs <folder> <postgres prefix> <keeper> <reader>
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const [, , out, postgres, keeper, reader] = process.argv;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const copy = (from, to) => cpSync(from, join(out, to), { recursive: true, dereference: true });
const strip = file => { chmodSync(file, 0o755); execFileSync("strip", ["-x", file], { stdio: "pipe" }); };

// The server and the web app in one file. Only packages with native parts or files of their own stay outside.
const result = await Bun.build({
  entrypoints: ["scripts/local-server.mjs"], outdir: join(out, "server/app/local"), naming: "[name].mjs", target: "bun", minify: true,
  external: ["sharp", "pdfjs-dist", "@napi-rs/canvas"], define: { "process.env.NODE_ENV": '"production"' },
});
if (!result.success) throw new AggregateError(result.logs);
copy("apps/web/dist/client", "server/app/client");
const modules = "server/app/node_modules/";
for (const name of ["sharp", "detect-libc", "semver", "@img/colour", ...[`sharp-${process.platform}-${process.arch}`, `sharp-libvips-${process.platform}-${process.arch}`].map(part => "@img/" + part)]) copy("node_modules/" + name, modules + name);
rmSync(join(out, modules, "sharp/src"), { recursive: true, force: true });
for (const file of ["package.json", "LICENSE", "legacy/build/pdf.mjs", "legacy/build/pdf.worker.mjs", "cmaps", "standard_fonts", "wasm", "iccs"]) copy("node_modules/pdfjs-dist/" + file, modules + "pdfjs-dist/" + file);
if (process.env.WITH_CANVAS) for (const name of ["canvas", `canvas-${process.platform}-${process.arch}`]) copy("node_modules/@napi-rs/" + name, modules + "@napi-rs/" + name);
for (const file of ["public/vendor/pdfjs", "public/brand/og-badge.png", "public/icon.png", "src/content", "skills/reslope/SKILL.md"]) copy(file, "server/" + file);
copy(realpathSync(process.execPath), "server/bun");
copy(reader, "server/reader");
copy(keeper, "server/keeper");

// PostgreSQL finds its share and lib folders from the place of its program.
for (const file of ["bin/postgres", "bin/initdb"]) copy(join(postgres, file), "postgres/" + file);
const library = process.platform === "darwin" ? "dylib" : "so";
for (const file of ["plpgsql", "dict_snowball"]) copy(join(postgres, "lib/postgresql", `${file}.${library}`), `postgres/lib/postgresql/${file}.${library}`);
copy(join(postgres, "lib", library === "so" ? "libpq.so.5" : "libpq.5.dylib"), "postgres/lib/" + (library === "so" ? "libpq.so.5" : "libpq.5.dylib"));
for (const file of ["postgres.bki", "postgresql.conf.sample", "pg_hba.conf.sample", "pg_ident.conf.sample", "information_schema.sql", "sql_features.txt", "snowball_create.sql", "system_constraints.sql", "system_functions.sql", "system_views.sql", "errcodes.txt", "timezone", "timezonesets", "tsearch_data", "extension/plpgsql.control", "extension/plpgsql--1.0.sql"]) copy(join(postgres, "share/postgresql", file), "postgres/share/postgresql/" + file);
for (const file of ["bin/postgres", "bin/initdb"]) strip(join(out, "postgres", file));
if (library === "dylib") execFileSync("install_name_tool", ["-change", join(realpathSync(postgres), "lib/libpq.5.dylib"), "@executable_path/../lib/libpq.5.dylib", join(out, "postgres/bin/initdb")], { stdio: "pipe" });
writeFileSync(join(out, "version.json"), JSON.stringify({ release: JSON.parse(readFileSync("package.json", "utf8")).version, postgres: 18 }) + "\n");
