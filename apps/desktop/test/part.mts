/** Deals the tests of a file out to several computers: RESLOPE_TEST_PART=2/3 runs every third one, from the second on.
    Only for files whose tests need nothing from each other. */
import { it as test } from "node:test";

const [part, parts] = (process.env.RESLOPE_TEST_PART || "1/1").split("/").map(Number);
if (!(part >= 1 && part <= parts)) throw new Error("RESLOPE_TEST_PART must be like 1/2");
let count = 0;
export const it = ((...args: Parameters<typeof test>) => count++ % parts === part - 1 ? test(...args) : undefined) as typeof test;
