// Whether sites may share the registrable domain of the app. Only a server with a single account can allow it, and it ends 30 days after a second one appears.
import { sameSite, suffixListed } from "@reslope/contracts/hosted-sites";
import { config } from "@/lib/config";
import { invalid } from "@/lib/hosted-sites/errors";
import { notify, readSetting, saveSetting, writeAudit } from "@/lib/hosted-sites/ledger";
import { bump } from "@/lib/hosted-sites/publishing";
import { createId } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { activeAccounts, administrators } from "./management";

const GRACE = 30 * 86_400_000;
interface Stored { policy?: "allow" | "deny"; /** When it was in force with a single account. */ since?: number; graceUntil?: number }
export interface SameSite {
  /** What the operator asked for. */
  policy: "allow" | "deny";
  /** New same-site host names can be bound. */
  binds: boolean;
  /** Those that exist are served. */
  serves: boolean;
  graceUntil: number | null;
}

/** Looks at the accounts each time, so a second account counts from its first sign-in and a restart changes nothing. */
export async function sameSitePolicy(q: RbacQuery, now: number): Promise<SameSite> {
  const stored = await readSetting<Stored>(q, "sameSite", {}), policy = config.cloud ? "deny" : stored.policy ?? config.hostedSites?.policy as "allow" | "deny" ?? "deny";
  if (policy === "deny") return { policy, binds: false, serves: false, graceUntil: null };
  const save = (next: Stored) => saveSetting(q, "sameSite", { ...(stored.policy && { policy: stored.policy }), ...next }, null, now);
  if ((await activeAccounts(q)).length === 1) {
    if (!stored.since || stored.graceUntil) await save({ since: stored.since ?? now });
    return { policy, binds: true, serves: true, graceUntil: null };
  }
  // It never was in force with a single account, so there is nothing to keep.
  if (!stored.since) return { policy, binds: false, serves: false, graceUntil: null };
  let { graceUntil } = stored;
  if (!graceUntil) {
    graceUntil = now + GRACE;
    await save({ since: stored.since, graceUntil });
    const hosts = (await sameSiteHosts(q)).map(({ host }) => host), message = `This server has a second account now. These host names share the domain of the app and stop on ${new Date(graceUntil).toISOString().slice(0, 10)}: ${hosts.join(", ") || "none"}. Move them to another domain.`;
    await writeAudit(q, { userId: null, ownerId: null, credentialId: null, credentialName: null, via: "scheduler", action: "same_site_grace", after: { graceUntil, hosts }, result: "done", requestId: createId("req") }, now);
    for (const id of await administrators(q)) await notify(q, id, message, null, now);
  }
  return { policy, binds: false, serves: graceUntil > now, graceUntil };
}
/** The addresses of the workspaces on Reslope Cloud are the app as well. */
export const sharesApp = (host: string) => { const { app, workspaces } = config.hostedSites!; return sameSite(host, app) || (!!workspaces && sameSite(host, workspaces)); };
export const sameSiteHosts = async (q: RbacQuery) => (await q("SELECT host,site_id,state FROM hosted_sites_bindings ORDER BY host"))
  .filter(row => sharesApp(String(row.host))).map(row => ({ host: String(row.host), siteId: String(row.site_id), state: String(row.state) }));

export async function setSameSite(q: RbacQuery, policy: "allow" | "deny", by: string | null, now: number) {
  const stored = await readSetting<Stored>(q, "sameSite", {});
  await saveSetting(q, "sameSite", policy === "allow" ? { policy, since: stored.since, graceUntil: stored.graceUntil } : { policy }, by, now);
  for (const { siteId } of await sameSiteHosts(q)) await bump(q, siteId);
}

export const sameSiteWarning = (host: string) => `${host} and the app at ${config.hostedSites!.app} share a registrable domain. Somebody who takes over the site can reach further towards the app than from another domain. A separate domain for sites is safer.${
  suffixListed(host.replace(/^\*\./, ""), config.hostedSites!.app) ? " The Public Suffix List separates the two, but not every browser has the newest list." : ""}`;

/** For a new domain, a new host name and its activation. Returns the warnings that go into the answer and the log. */
export async function checkSameSite(q: RbacQuery, host: string, acknowledged: boolean | undefined, now: number): Promise<string[]> {
  if (!sharesApp(host.replace(/^\*\./, ""))) return [];
  const { binds, policy } = await sameSitePolicy(q, now);
  if (!binds) throw invalid("same_site_denied", policy === "deny"
    ? `${host} shares the registrable domain of the app. An administrator can allow that with RESLOPE_SITES_SAME_SITE=allow on a server with a single account.`
    : `${host} shares the registrable domain of the app, which is allowed only while a single account can sign in.`);
  const warning = sameSiteWarning(host);
  if (!acknowledged) throw invalid("acknowledgement_required", `${warning} Send acknowledgeSameSite: true to go on.`, { warnings: [warning] });
  return [warning];
}
