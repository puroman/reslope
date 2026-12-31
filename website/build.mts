/* `bun website/build.mts` makes `website/dist`, the folder that reslope.dev serves, and `website/cloud/dist`, the page of the
   waitlist. It needs Chrome in E2E_CHROME, because the pictures are taken from the app that it has just built.
   `--keep-pictures` leaves the pictures of the last build, for work on the page alone. */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import sharp from "sharp";
import { buildApps, bundle, type License } from "./app/build.mts";
import { takePictures } from "./pictures.mts";
import { LARGE, sceneFile, SCENES, SMALL } from "./src/pictures.ts";
import { cloudPage, homePage } from "./src/document.tsx";

const here = import.meta.dirname, dist = join(here, "dist"), cloud = join(here, "cloud/dist"), kept = join(here, "dist.pictures");
const keep = process.argv.includes("--keep-pictures") && existsSync(join(dist, "img"));

rmSync(kept, { recursive: true, force: true });
if (keep) renameSync(join(dist, "img"), kept);
for (const folder of [dist, cloud]) { rmSync(folder, { recursive: true, force: true }); mkdirSync(join(folder, "img"), { recursive: true }); }
cpSync(join(here, "public"), dist, { recursive: true });

const licenses = [...await bundle(join(here, "src/main.tsx"), dist, "site"), ...await buildApps(join(dist, "app"))];
if (keep) { rmSync(join(dist, "img"), { recursive: true }); renameSync(kept, join(dist, "img")); } else await takePictures(join(dist, "app"), join(dist, "img"));
for (const scene of SCENES) for (const [width, quality] of [[LARGE, 65], [SMALL, 75]]) await sharp(join(here, "scenes", scene + ".webp")).resize({ width }).webp({ quality, effort: 6 }).toFile(join(dist, sceneFile(scene, width)));

/** A browser that kept the last version of a file asks for the new one. */
const marked = (name: string) => `${name}?v=${createHash("sha256").update(readFileSync(join(dist, name))).digest("hex").slice(0, 10)}`;
writeFileSync(join(dist, "index.html"), homePage({ styles: marked("site.css"), script: marked("site.js") }));
writeFileSync(join(dist, "licenses.txt"), notices(licenses));

for (const file of ["icon.svg", "inter.woff2", "inter-license.txt", "site.css", ...(["dawn", "dusk"] as const).flatMap(scene => [sceneFile(scene), sceneFile(scene, SMALL)])]) cpSync(join(dist, file), join(cloud, file));
writeFileSync(join(cloud, "index.html"), cloudPage(marked("site.css")));
console.log(`${basename(dist)} and cloud/${basename(cloud)} are ready`);

/** The licenses of what the site and the apps in its frames are made of. */
function notices(parts: License[]) {
  const read = (path: string) => readFileSync(join(here, "..", path), "utf8").trim();
  const sections = ["LICENSE", "NOTICE", "licenses/shadcn-ui.txt", "licenses/t3code.txt", "licenses/coss-ui.txt", "website/public/inter-license.txt"].map(read);
  for (const [name, { identifier, text }] of new Map(parts.map(part => [`${part.name}@${part.version}`, part]))) {
    if (!text?.trim()) throw new Error("Missing license for " + name);
    sections.push(`${name} (${identifier})\n\n${text.trim()}`);
  }
  return sections.join("\n\n--------\n\n") + "\n";
}
