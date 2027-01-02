#!/usr/bin/env node
import * as cli from "../dist/cli.js";
process.exitCode = await cli.run(process.argv.slice(2));
