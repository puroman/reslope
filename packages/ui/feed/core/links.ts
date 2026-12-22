import type { ArtifactStatus } from "@reslope/contracts/artifact-status";

type Source = { slug: string; status?: ArtifactStatus; thumbnailVersion?: string };
export const officialLink = (slug: string, id: string) => "/s/" + slug + "?version=" + encodeURIComponent(id);

export function coverSource<T extends Source>(site: T, reference: string, entrance?: string, preview?: string) {
  const { slug, status, thumbnailVersion } = site;
  const href = entrance ?? reference;
  const target = status?.recommended;
  const url = "/api/preview/" + encodeURIComponent(slug) + "?thumb=1";
  if (reference !== href || target?.basis !== "official" || target.slug !== slug || !target.versionId)
    return { href, site, src: preview ?? url };
  const id = target.versionId;
  const valid = thumbnailVersion === id || thumbnailVersion?.startsWith(id + ".p");
  const src = url + "&" + new URLSearchParams({ __artifact_version: id });
  return { href, src, site: valid ? site : { ...site, thumbnailVersion: undefined } };
}
