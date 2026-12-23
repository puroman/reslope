#!/usr/bin/env -S bun --no-env-file --config=/dev/null
// Bun reads .env and bunfig.toml from the current directory. The CLI runs in folders we do not control.
import * as cli from "../dist/cli.js";
process.exitCode = await cli.run(process.argv.slice(2));
