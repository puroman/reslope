// The icon of a site: what somebody set, else what the version has, else the icon of this server.
import { createHash } from "node:crypto";
import { draw, MAX_FILE_BYTES, versionPicture } from "@/lib/application/artifact-icon";
import { rbacQuery } from "@/lib/db";
import { versionIcon } from "@/lib/db-sites";
import { conflict, invalid, SiteError } from "@/lib/hosted-sites/errors";
import { dropIcon, readIcon, writeIcon } from "@/lib/hosted-sites/icons";
import { bump, liveHosts, readState } from "@/lib/hosted-sites/publishing";
import { versionRules } from "@/lib/site-rules";
import { liveVersion } from "@/lib/site-records";
import type { Site } from "@/lib/types";
import { openArtifact, requireHosts } from "./artifact";
import { handle, type Context } from "./context";
import { byOf } from "./records";

const shown = (picture: Buffer) => ({ type: "image/png", size: picture.length, base64: picture.toString("base64") });

async function iconOf({ q }: Pick<Context, "q">, site: Site) {
  const set = await readIcon(q, site.id);
  if (set) return { source: "setting", updatedAt: set.updatedAt, ...shown(set.picture) };
  const version = liveVersion(site), { files, static: { root } } = await versionRules(site.id, version), file = root + "/favicon.ico";
  if (files.has(file)) return { source: "version", version, path: file };
  const picture = await versionPicture(version);
  return picture ? { source: "version", version, path: await versionIcon(version), ...shown(picture) } : { source: "server" };
}

export const iconHandlers = {
  site_icon_get: handle("site_icon_get", {
    async run({ q, caller }, { slug }) { return { icon: await iconOf({ q }, await openArtifact({ q, caller }, slug, "drafts")) }; },
  }),
  site_icon_set: handle("site_icon_set", {
    async prepare({ caller }, { slug, content }) {
      await openArtifact({ q: rbacQuery, caller }, slug, "publish");
      if (!/^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(content)) throw invalid("invalid_input", "The content is not base64.");
      const file = Buffer.from(content, "base64");
      if (file.length > MAX_FILE_BYTES) throw new SiteError(413, "icon_too_large", "An icon may have up to 2 MB.");
      const picture = await draw(file);
      if (!picture) throw invalid("icon_not_readable", "The file cannot be drawn. Use a PNG, SVG, WebP or JPEG file.");
      return { picture, hash: createHash("sha256").update(picture).digest("hex").slice(0, 16) };
    },
    async run(context, { slug }, icon) {
      const { q, caller, now } = context, site = await openArtifact(context, slug, "publish", { lock: true });
      requireHosts(caller, await liveHosts(q, site.id));
      if ((await readState(q, site.id)).requireReview) throw conflict("review_required", "This site needs approvals, and an icon that is set has none. Put the icon into the version and publish that.");
      const before = (await readIcon(q, site.id))?.hash ?? null;
      await writeIcon(q, site.id, icon, byOf(context), now);
      if (before !== icon.hash) await bump(q, site.id);
      await context.record({ site, before: { icon: before }, after: { icon: icon.hash } });
      return { icon: await iconOf(context, site) };
    },
  }),
  site_icon_remove: handle("site_icon_remove", {
    async run(context, { slug }) {
      const { q, caller } = context, site = await openArtifact(context, slug, "publish", { lock: true });
      requireHosts(caller, await liveHosts(q, site.id));
      const before = await dropIcon(q, site.id);
      if (before) {
        await bump(q, site.id);
        await context.record({ site, before: { icon: before }, after: { icon: null } });
      }
      return { icon: await iconOf(context, site) };
    },
  }),
};
