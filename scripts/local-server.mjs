// Reslope for one person on their own computer. See docs/LOCAL-MODE.md.
import { startLocalServer } from "../apps/api/dist/local.mjs";
import { createWebHandler } from "../apps/web/dist/server/entry.server.js";

await startLocalServer(createWebHandler);
