import { extname } from "node:path";
import { rbacQuery } from "./db";
import { mainSharingActiveSql } from "./sharing-sql";
import { getStorage, safeRelativePath } from "./storage";

const types = new Map(Object.entries({
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
  ".gif": "image/gif", ".ico": "image/x-icon", ".svg": "image/svg+xml",
}));

const verified = `FROM hosted_sites_bindings b
  JOIN hosted_sites_domains d ON b.domain_id=d.id AND d.trust='verified'
  JOIN sites s ON s.id=b.site_id AND (d.tenant_id IS NULL OR d.tenant_id=s.tenant_id)
  JOIN tenants t ON s.tenant_id=t.id AND t.disabled_at IS NULL`;

export const hostedSiteReader = {
  async allowCertificate(host: string) {
    const rows = await rbacQuery(`SELECT b.host ${verified} WHERE b.host=$1 AND b.state<>'suspended'
      AND s.deleted_at IS NULL AND s.taken_down_at IS NULL`, [host]);
    return rows.length === 1;
  },
  async read(host: string, path: string) {
    const [page] = await rbacQuery(`SELECT s.id,s.official_version_id,b.generation,b.noindex
      ${verified}
      JOIN versions v ON v.site_id=s.id AND v.id=s.official_version_id
      JOIN users u ON u.id=s.owner_id AND u.disabled_at IS NULL
      WHERE b.host=$1 AND b.state='on' AND b.activated_by=s.owner_id
        AND b.approved_version=s.official_version_id AND b.approved_revision=s.official_revision
        AND s.deleted_at IS NULL AND s.taken_down_at IS NULL AND s.purged_at IS NULL
        AND s.draft=FALSE AND s.visibility IN ('public','unlisted') AND ${mainSharingActiveSql}`, [host]);
    const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    if (!page) return missing();
    const site = String(page.id), version = String(page.official_version_id);
    const file = safeRelativePath("public/" + path);
    const storage = getStorage();
    if (await storage.stat(site, version, file) !== "file") return missing();
    const body = await storage.read(site, version, file);
    return new Response(body as BodyInit, { headers: {
      "Cache-Control": "no-store", "Content-Type": types.get(extname(file).toLowerCase()) ?? "application/octet-stream",
      "X-Reslope-Version": version, "X-Reslope-Generation": String(page.generation),
      "X-Reslope-Index": Number(page.noindex) === 0 ? "on" : "off",
    } });
  },
};
