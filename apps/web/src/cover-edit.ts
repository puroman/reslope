import type { ArtifactMetadata } from "@reslope/contracts/browser";
import { coverType, type CoverType, type Illustration } from "@reslope/contracts/covers";
import { illustrationSchema } from "@reslope/contracts/covers/input";
import { answerInTime, call } from "@reslope/ui/reader/site-data";
import type { Presentation } from "./presentation";

export function allowedToDesign(item: Presentation["items"][number], enabled: boolean) {
  return enabled && !!item.permissions?.canRename && item.kind !== "document" && !item.history && !item.takenDownAt &&
    item.status?.recommended?.basis !== "replacement";
}

export type Jacket = {
  slug: string; title: string; kind: "single" | "folder"; version: string; revision: number;
  card?: Illustration; template: CoverType; replace: boolean;
};

const path = (slug: string) => "/api/v1/artifacts/" + encodeURIComponent(slug);

/** Recheck the reader's access. A listing can be old, or point at a different official version.
 * Never ask for the artifact body or accept a preview that we wouldn't know how to preserve. */
export async function readJacket(request: typeof fetch, slug: string, signal: AbortSignal): Promise<Jacket | undefined> {
  const url = path(slug);
  const site = await call<ArtifactMetadata>(request, url + "?view=metadata&controls=reader", "", { signal });
  const target = site.status?.recommended, version = site.version?.id;
  if (!site.permissions?.canRename || site.slug !== slug || !version || (site.kind !== "folder" && site.kind !== "single")
    || (target && (target.slug !== slug || target.versionId !== version))) return;
  const preview = await call<{ revision: number; source: string; card?: unknown; coverVersionId?: string }>(
    request, url + "/preview", "", { signal });
  if (!Number.isSafeInteger(preview.revision) || preview.revision < 0 ||
    !["default", "html", "png", "auto", "page", "card"].includes(preview.source)) return;
  const card = preview.source === "card" ? illustrationSchema.safeParse(preview.card).data : undefined;
  if (preview.source === "card" && (!preview.card || typeof preview.card !== "object" || Array.isArray(preview.card))) return;
  if (preview.coverVersionId !== undefined || (preview.card && typeof preview.card === "object" && "template" in preview.card)) {
    if (!card || preview.coverVersionId !== version) return;
  }
  return {
    slug, title: site.title, kind: site.kind, version, revision: preview.revision, card,
    template: card?.template ?? coverType({ kind: site.kind, tags: site.details?.tags }),
    replace: !card && preview.source !== "default" && preview.source !== "auto",
  };
}

export function saveJacket(request: typeof fetch, view: Jacket, card: Illustration | null) {
  const params = new URLSearchParams({ expected_version: view.version, expected_preview_revision: String(view.revision) });
  return call(request, path(view.slug) + "/preview?" + params, "", {
    method: card ? "PUT" : "DELETE", signal: answerInTime(),
    body: card ? { card: illustrationSchema.parse(card) } : undefined,
  });
}
