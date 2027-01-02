// The share domain: whether it is ready, and where an opened link is on it.
import { config } from "./config";
import { rbacQuery } from "./db";
import { shareOf, whyClosed } from "./hosted-sites/shares";
import { presentedCertificate, type Certificate } from "./site-dns";

let checked: { until: number; ready: boolean } | undefined, look: typeof presentedCertificate = presentedCertificate;
export function __setShareCertificateForTests(certificate: Certificate | null | undefined) { checked = undefined; look = certificate === undefined ? presentedCertificate : async () => certificate; }

/**
 * One certificate covers every name below the domain. Without it nothing is served there and links stay in the reader, because a certificate
 * for each share would write its name into the public logs.
 */
export async function shareDomainReady(now = Date.now()): Promise<boolean> {
  const domain = config.hostedSites?.share;
  if (!domain) return false;
  if (checked && checked.until > now) return checked.ready;
  const found = await look("www." + domain, 3000);
  const ready = !!found && found.names.includes("*." + domain) && Date.parse(found.validUntil) > now && (found.trusted || config.siteTls === "internal");
  checked = { ready, until: now + (ready ? 300_000 : 15_000) };
  return ready;
}
export const shareHost = (name: string) => `${name}.${config.hostedSites!.share}`;

/** Where somebody without an account goes instead of the reader. Null when the link was not opened there. */
export async function shareAddress(siteId: string, link: string | null, now = Date.now()): Promise<string | null> {
  if (!config.hostedSites?.share) return null;
  const row = await shareOf(rbacQuery, siteId, link);
  return row && !whyClosed(row, now).length && await shareDomainReady(now) ? `https://${shareHost(String(row.id))}/` : null;
}
