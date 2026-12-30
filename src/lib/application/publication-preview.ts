import { getPreviewSkill, hasAgentPreview } from "@/lib/agent-preview";
import { getSiteView } from "@/lib/sites";
import { getStorage } from "@/lib/storage";
import { getSitePreview } from "@/lib/site-preview";

/** Advisory only. A failed inspection must never turn a saved publish into a failed one. */
export async function publicationPreview(result: Record<string, unknown>) {
  if (typeof result.slug !== "string" || typeof result.versionId !== "string") return;
  try {
    const view = await getSiteView(result.slug);
    if (!view || view.version.id !== result.versionId || view.site.kind === "document") return;
    const { site, version } = view;
    const stored = await getSitePreview(site.id);
    if (stored && ["page", "html", "png"].includes(stored.source)) return;
    if (stored?.source === "card") {
      const card = JSON.parse(stored.body);
      if (card.image || (card.template && stored.coverVersionId === version.id)) return;
    }
    const files = site.kind === "single" ? [version.entry]
      : version.packageMeta?.files.map(file => file.path) ?? await getStorage().list(site.id, version.id);
    if (hasAgentPreview(files) || !files.some(file => /\.html?$/i.test(file))) return;
    const args = { slug: site.slug, require_visual: true, expected_version: version.id, expected_preview_revision: stored?.revision ?? 0 };
    return {
      tool: "reslope_set_preview",
      arguments: args,
      message: "The feed uses an automatic capture. For a new report, prototype or gallery, finish its feed preview before returning the reader link. Follow the preview skill in `skill`: find the artifact's one idea, choose a visual form that carries it, take the artifact's colors and type, compose for a thumbnail, keep every number true and check the result. Then call reslope_set_preview with the supplied arguments and card.template (an illustrated cover), html (a complete static visual) or png; for html it returns layout problems found when rendering, so fix them and submit again. A text-only card only supplies fallback copy. Keep automatic capture for an explicit quick upload.",
      skill: getPreviewSkill(),
    };
  } catch {
    return undefined;
  }
}
