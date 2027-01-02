import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function syncRelease(root: string, release?: string) {
  const read = (file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));
  const write = (file: string, data: object) => writeFileSync(join(root, file), JSON.stringify(data, null, 2) + "\n");
  const project = read("package.json"), cli = read("cli/package.json"), server = read("server.json");
  if (release) project.version = release;
  cli.version = server.version = server.packages[0].version = project.version;
  if (release) write("package.json", project);
  write("cli/package.json", cli);
  write("server.json", server);
}

if (import.meta.main) syncRelease(process.cwd());
