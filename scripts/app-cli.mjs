/**
 * The command `reslope` inside the desktop app: the command line of this release, and `reslope command-line`, which says whether terminals find it and changes that.
 * apps/desktop/package/command-line.mjs bundles it. `RESLOPE_RELEASE` and `RESLOPE_PROGRAM` come from there.
 */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createCommandLine, staysThere, thisComputer } from "../apps/desktop/src/command-line/index.ts";
import { run } from "../cli/src/cli.ts";

const values = process.argv.slice(2), windows = process.platform === "win32";
if (values[0] !== "command-line") process.exitCode = await run(values);
else {
  const home = homedir(), data = join({ win32: process.env.APPDATA, darwin: join(home, "Library/Application Support") }[process.platform] ?? process.env.XDG_CONFIG_HOME ?? join(home, ".config"), "Reslope");
  // The bundle lies in cli/lib, and the program that terminals start in cli/bin. On Windows both are one file.
  const program = windows ? process.execPath : join(dirname(import.meta.dirname), "bin/reslope"), act = values[1] ?? "status", command = createCommandLine(thisComputer(program, home, data));
  if (values.length > 2 || !["status", "on", "off", "start", "remove"].includes(act)) {
    console.error("Usage: reslope command-line [status|on|off]");
    process.exitCode = 2;
  } else try {
    if (act === "on" && !staysThere(program)) throw Error("Move Reslope to the Applications folder first.");
    const now = act === "on" || act === "off" ? await command.turn(act === "on") : (act !== "status" && await command[act](), await command.state());
    console.log(JSON.stringify({ release: RESLOPE_RELEASE, program, ...now }, null, 2));
    if (act === "on" && now.is !== "on") process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
