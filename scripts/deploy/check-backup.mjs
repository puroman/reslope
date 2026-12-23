// Read the COPY rows emitted by pg_restore, never SQL from the running database.
// Purging removes files but keeps version rows. Packed versions count logical files.
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const root = process.argv[2];
const purged = new Set(), versions = [];
let columns, table, initialized = false;

function refuse(message) {
  console.error(message);
  process.exit(1);
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!table) {
    const copy = /^COPY public\.(sites|versions|site_data) \((.+)\) FROM stdin;$/.exec(line);
    if (!copy) continue;
    table = copy[1];
    columns = copy[2].split(", ");
    if (table === "versions") initialized = true;
    continue;
  }
  if (line === "\\.") { table = undefined; continue; }
  if (!root) continue; // S3 objects are backed up separately.
  const fields = line.split("\t");
  const get = name => fields[columns.indexOf(name)];
  if (table === "sites" && get("purged_at") && get("purged_at") !== "\\N") purged.add(get("id"));
  if (table === "site_data") {
    const key = get("object_key");
    if (!/^sites\/[\w-]+\/_data\/[\w-]+\.sqlite$/.test(key)) refuse("Invalid data snapshot path.");
    const path = join(root, key), file = lstatSync(path, { throwIfNoEntry: false });
    if (!file?.isFile()) refuse(`The backup is missing the live data snapshot ${key}.`);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest("hex") !== get("sha256") || String(file.size) !== get("byte_size")) {
      console.warn(`Warning: Snapshot ${key} differs from the size or SHA-256 in db.dump. An older backup may still have a good copy.`);
    }
  }
  if (table === "versions") versions.push({
    site: get("site_id"), id: get("id"), count: Number(get("file_count")), bytes: Number(get("byte_size")),
    packed: !!get("package_meta") && get("package_meta") !== "\\N",
  });
}
if (table || !initialized) refuse("The dump has no complete versions table. Check that the database is initialized.");

for (const { site, id, count, bytes, packed } of versions) {
  if (purged.has(site)) continue;
  if (!site || !id || !/^[\w-]+$/.test(site) || !/^[\w-]+$/.test(id) || !Number.isSafeInteger(count) || !Number.isSafeInteger(bytes))
    refuse("Cannot verify the version records in this backup.");
  const dir = join(root, "sites", site, id);
  let files = 0, size = 0;
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    for (const item of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!item.isFile()) continue;
      files++;
      size += lstatSync(join(item.parentPath, item.name)).size;
    }
  }
  if ((!packed && files !== count) || (count > 0 && !files) || size !== bytes)
    refuse("The local files do not match the published versions in db.dump.");
}
