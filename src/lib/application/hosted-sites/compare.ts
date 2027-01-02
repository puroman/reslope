// Compares a site with the website that it takes the place of, address by address, before the DNS moves.
import { createHash } from "node:crypto";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { conflict, invalid, missing, SiteError } from "@/lib/hosted-sites/errors";
import { SafeFetchError, safeFetch } from "@/lib/safe-fetch";
import { askFront } from "@/lib/site-dns";
import { differences, inThread, type Seen } from "@/lib/site-rules";
import { openArtifact } from "./artifact";
import { handle } from "./context";

const MOST = 500, AT_ONCE = 6, TIME = 45_000, LARGEST = 16 * 1024 * 1024, TOGETHER = 512 * 1024 * 1024, LONGEST = 1000, ANY = Array.from({ length: 400 }, (_, index) => 200 + index).filter(status => status !== 204 && status !== 304);
/** Accounts with a comparison that runs. Each may have one, so nobody can keep the others out. */
const running = new Set<string>();

/** The public website, as any visitor gets it. */
async function fromSource(address: URL) {
  const response = await safeFetch(address, { allowedHost: address.hostname, allowedPort: Number(address.port || 443), allowPrivate: config.privateDestinations.has(address.hostname), acceptStatuses: ANY, large: true, headers: { "User-Agent": "Reslope-Compare" } });
  return { status: response.status, type: response.headers.get("content-type") ?? "", location: response.headers.get("location"), noindex: /noindex/i.test(response.headers.get("x-robots-tag") ?? ""), body: new Uint8Array(await response.arrayBuffer()) };
}
/** The site, through the web server in front of this installation. What the public DNS says does not matter. */
async function fromSite(host: string, path: string) {
  const { status, headers, body } = await askFront(host, path, LARGEST);
  return { status, type: String(headers["content-type"] ?? ""), location: typeof headers.location === "string" ? headers.location : null, noindex: /noindex/i.test(String(headers["x-robots-tag"] ?? "")), body: new Uint8Array(body) };
}
const clip = <T>(value: T) => typeof value === "string" && value.length > LONGEST ? value.slice(0, LONGEST) + "…" : value;
const told = (error: unknown, host: string) => `${host}: ${error instanceof SafeFetchError || error instanceof SiteError ? error.message : "no answer"}`;

export const compareHandlers = {
  site_compare: handle("site_compare", {
    async prepare({ caller }, { slug, source, hostname, paths }) {
      const site = await openArtifact({ q: rbacQuery, caller }, slug, "write"), base = URL.parse(source);
      if (base?.protocol !== "https:" || base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw invalid("invalid_source", "source is the address of a website, such as https://www.example.com.");
      const bound = await rbacQuery("SELECT host,staging FROM hosted_sites_bindings WHERE site_id=$1", [site.id]), target = bound.find(row => row.host === hostname);
      if (hostname && !target) throw missing("Host name");
      const account = caller!.userId!;
      if (running.has(account)) throw conflict("compare_running", "Your account already compares a site. Wait for its answer.");
      if (running.size >= 3) throw new SiteError(503, "busy", "The server already compares other sites. Try again in a minute.");
      running.add(account);
      try {
        const names = new Set([base.host, ...bound.map(row => String(row.host))]), queue = [...new Set(paths ?? ["/", "/sitemap.xml", "/robots.txt"])], known = new Set(queue), until = Date.now() + TIME;
        const pages: ({ path: string } & Omit<Seen, "content"> & { sha256: string })[] = [], changed: { path: string; differences: ReturnType<typeof differences> }[] = [], failed: { path: string; message: string }[] = [];
        let checked = 0, bytes = 0;
        const seenAt = (address: string, answer: Awaited<ReturnType<typeof fromSource>>) => { bytes += answer.body.length; return inThread(site.id, "look", { answer, address, hosts: [...names] }, {}); };
        const one = async (path: string) => {
          // Put together as text: with two slashes at its start, a path would name another host.
          const address = new URL(base.origin + path);
          let from: Awaited<ReturnType<typeof seenAt>>;
          try { from = await seenAt(address.href, await fromSource(address)); } catch (error) { failed.push({ path, message: told(error, base.host) }); return; }
          if (!paths) for (const link of from.links) if (!known.has(link) && known.size < MOST) { known.add(link); queue.push(link); }
          if (!hostname) { const { content, ...seen } = from.seen; pages.push({ path, ...seen, sha256: /^[\da-f]{64}$/.test(content) ? content : createHash("sha256").update(content).digest("hex") }); return; }
          try {
            const found = differences(from.seen, (await seenAt(address.href, await fromSite(hostname, address.pathname + address.search))).seen, Number(target!.staging) === 1);
            if (found.length) changed.push({ path, differences: found.map(one => ({ ...one, source: clip(one.source), site: clip(one.site) })) });
          } catch (error) { failed.push({ path, message: told(error, hostname) }); }
        };
        await new Promise<void>((resolve, reject) => {
          let open = 0;
          const next = () => {
            while (open < AT_ONCE && queue.length && Date.now() < until && bytes < TOGETHER) {
              open++; checked++;
              one(queue.shift()!).then(() => { open--; next(); }, reject);
            }
            if (!open) resolve();
          };
          next();
        });
        const order = (a: { path: string }, b: { path: string }) => a.path < b.path ? -1 : 1;
        return { source: base.origin, hostname: hostname ?? null, checked, same: hostname ? checked - changed.length - failed.length : null, differences: changed.sort(order), failed: failed.sort(order), left: queue, ...(!paths && known.size === MOST && { hint: `This looked for up to ${MOST} addresses, and the website can have more. Name the others in paths.` }), ...(!hostname && { pages: pages.sort(order) }) };
      } finally { running.delete(account); }
    },
    async run({ q, caller }, { slug }, result) {
      await openArtifact({ q, caller }, slug, "write");
      return result;
    },
  }),
};
