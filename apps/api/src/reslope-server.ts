// Commands for whoever runs this server, started in its API container: docker compose exec api reslope-server …
import { open, rm } from "node:fs/promises";
import { parseArgs } from "node:util";
import { bootstrapManager } from "@/lib/application/hosted-sites/management";
import { closeDb, rbacTransaction } from "@/lib/db";
import { refreshSettings } from "@/lib/settings";
import { validateRuntimeConfig } from "./runtime-config";

const USAGE = "Usage: reslope-server grants bootstrap --user <email> --out <new file>";

async function bootstrap(args: string[]) {
  const { values: { user, out } } = parseArgs({ args, options: { user: { type: "string" }, out: { type: "string" } } });
  if (!user || !out) throw new Error(USAGE);
  validateRuntimeConfig();
  await refreshSettings();
  // The file comes first, so that no credential exists that nobody has.
  const file = await open(out, "wx", 0o600);
  try {
    const { expiresAt } = await rbacTransaction(async q => {
      const issued = await bootstrapManager(q, user, Date.now());
      await file.writeFile(issued.credential + "\n");
      return issued;
    });
    console.log(`Wrote the management credential of ${user} to ${out}. It works until ${new Date(expiresAt).toISOString()}. Use it with RESLOPE_TOKEN for "reslope grants create", then delete the file.`);
  } catch (error) {
    await rm(out, { force: true });
    throw error;
  } finally { await file.close(); }
}

try {
  const [group, command, ...args] = process.argv.slice(2);
  if (group !== "grants" || command !== "bootstrap") throw new Error(USAGE);
  await bootstrap(args);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally { await closeDb(); }
