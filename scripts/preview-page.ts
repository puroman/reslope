// Prints a page as the server gives it to an app: the source comes in, and the options of `framePage` are the only argument.
// For the phone app's trial (`apps/mobile/scripts/hostile.mjs`), which may not import the server's code.
import { readFileSync } from "node:fs";
import { framePage } from "../src/lib/viewing/page";

process.stdout.write(framePage(readFileSync(0, "utf8"), JSON.parse(process.argv[2])));
