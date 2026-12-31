/* Opens every link of the built page that leads to another site. It needs the network, so it is for the hour before
   publishing and not for every change. `bun website/checks/links.mts` */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { each, report, SITE } from "./browser.mts";

const page = readFileSync(join(SITE, "index.html"), "utf8"), wrong: string[] = [];
const links = [...new Set([...page.matchAll(/<a [^>]*href="(https:[^"]+)"/g)].map(([, link]) => link.replaceAll("&amp;", "&")))];
await each(links, async link => {
  const status = await fetch(link, { signal: AbortSignal.timeout(20_000) }).then(answer => answer.status, error => (error as Error).message);
  if (status !== 200) wrong.push(`${link}: ${status}`);
});
report(`${links.length} links`, wrong);
