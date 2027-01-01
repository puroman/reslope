// What the public DNS says about a host name, and the certificate that the web server in front presents for it.
import { Resolver } from "node:dns/promises";
import { connect } from "node:tls";
import { config } from "@/lib/config";

export interface SiteDns {
  /** The joined strings of each TXT record. Empty when the name has none. Throws when nobody could tell. */
  txt(name: string): Promise<string[]>;
  addresses(name: string): Promise<string[]>;
}
const absent = new Set(["ENOTFOUND", "ENODATA"]);
const none = (error: unknown) => { if (absent.has(String((error as NodeJS.ErrnoException).code))) return []; throw error; };
function resolver() {
  const found = new Resolver({ timeout: 3000, tries: 2 });
  if (config.siteDnsServers.length) found.setServers(config.siteDnsServers);
  return found;
}
const system: SiteDns = {
  txt: name => resolver().resolveTxt(name).then(rows => rows.map(parts => parts.join("")), none),
  async addresses(name) {
    const dns = resolver();
    return (await Promise.all([dns.resolve4(name).catch(none), dns.resolve6(name).catch(none)])).flat();
  },
};
let current = system;
export const siteDns: SiteDns = { txt: name => current.txt(name), addresses: name => current.addresses(name) };
export function __setSiteDnsForTests(dns: SiteDns | null) { current = dns ?? system; }

/** Whether visitors of the host name reach this server. Null when nobody can tell. */
export async function reachesServer(host: string, app: string): Promise<boolean | null> {
  try {
    const own = new Set((await Promise.all((config.siteAddresses.length ? config.siteAddresses : [app]).map(async name => /^[\d.]+$|:/.test(name) ? [name] : siteDns.addresses(name)))).flat());
    if (!own.size) return null;
    const found = await siteDns.addresses(host);
    return found.length > 0 && found.every(address => own.has(address));
  } catch { return null; }
}

export interface Certificate { issuer: string | null; names: string[]; validFrom: string; validUntil: string; trusted: boolean }
/** Opens a TLS connection to the web server in front with this name. With on-demand certificates that also makes it fetch a missing one. */
export function presentedCertificate(host: string, timeout: number): Promise<Certificate | null> {
  const [name, port = "443"] = config.siteTlsAddress.split(":");
  return new Promise(resolve => {
    const socket = connect({ host: name, port: Number(port), servername: host, rejectUnauthorized: false, timeout });
    const done = (answer: Certificate | null) => { socket.destroy(); resolve(answer); };
    socket.once("secureConnect", () => {
      const { issuer, subjectaltname = "", valid_from: validFrom, valid_to: validUntil } = socket.getPeerCertificate();
      if (!validUntil) return done(null);
      const names = subjectaltname.split(", ").map(part => part.replace(/^DNS:/, ""));
      done({ issuer: [issuer?.O, issuer?.CN].flat().filter(Boolean).join(" ") || null, names, validFrom: new Date(validFrom).toISOString(), validUntil: new Date(validUntil).toISOString(),
        trusted: socket.authorized && names.length > 0 });
    });
    socket.once("error", () => done(null));
    socket.once("timeout", () => done(null));
  });
}
