/** Prints what macOS has written about programs that crashed since the file `since` was made: `bun test/crashes.mjs <since> [folder]`. The Mac job runs it after a step that failed. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [since, folder = join(homedir(), "Library/Logs/DiagnosticReports")] = process.argv.slice(2), start = statSync(since).mtimeMs;
/** The newest first. PostgreSQL ends like this too, in the tests with a full disk. */
function list() {
  const written = path => statSync(path).mtimeMs;
  try { return readdirSync(folder).filter(name => name.endsWith(".ips")).map(name => join(folder, name)).filter(path => written(path) > start).sort((a, b) => written(b) - written(a)); } catch { return []; }
}
// macOS writes a report some seconds after the crash.
await new Promise(done => setTimeout(done, 10_000));
const reports = list();
if (!reports.length) console.log("macOS has written no report of a crash.");
for (const path of reports.slice(0, 10)) try {
  // The first line is a summary of its own.
  const text = readFileSync(path, "utf8"), { procName, pid, parentProc, captureTime, procLaunch, osVersion, exception, termination, vmRegionInfo, asi, faultingThread = 0, threads, usedImages } = JSON.parse(text.slice(text.indexOf("\n")));
  const { name, queue, frames } = threads[faultingThread], images = new Set(frames.map(({ imageIndex }) => usedImages[imageIndex]));
  console.log([`\n${procName} ${pid}, started by ${parentProc} at ${procLaunch}, crashed at ${captureTime} on ${osVersion.train} (${osVersion.build})`,
    ...Object.entries({ exception, termination, vmRegionInfo, asi }).filter(([, value]) => value).map(([title, value]) => `${title}: ${JSON.stringify(value)}`),
    `Thread ${faultingThread} ${name ?? ""} ${queue ?? ""}`,
    ...frames.map(({ imageIndex, imageOffset, symbol, symbolLocation }, index) => `  ${index} ${usedImages[imageIndex].name} 0x${imageOffset.toString(16)}${symbol ? ` ${symbol} + ${symbolLocation}` : ""}`),
    // With these, a place without a name can be looked up in the symbols of that build.
    ...[...images].map(({ name, uuid }) => `  ${name} is ${uuid}`)].join("\n"));
} catch (error) { console.log(`${path} cannot be read: ${error.message}`); }
if (reports.length > 10) console.log(`\nand ${reports.length - 10} more`);
