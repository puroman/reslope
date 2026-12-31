import { cleanName } from "@reslope/connections/names";
import type { TemplateSummary } from "@reslope/contracts/templates";
import type { TemplateCard } from "@/data";

/** What the app shows of a template, or nothing if its id cannot be part of an address. */
export function templateCard(item: TemplateSummary, workspace: string): TemplateCard | undefined {
  const { id, title, description, scope, kind, sourceSlug = "", authorName, versionCreatedAt, thumbnailVersion = "" } = item;
  if (!/^[\w-]{1,200}$/.test(id)) return;
  const pictured = /^[\w-]{1,100}$/.test(sourceSlug) && /^[\w.-]{1,150}$/.test(thumbnailVersion), name = cleanName(title, 120);
  return {
    id, workspace, description, scope, title: name, author: cleanName(authorName ?? "") || undefined, madeAt: Number.isFinite(versionCreatedAt) ? versionCreatedAt : undefined,
    picture: { slug: pictured ? sourceSlug : id, title: name, kind, ...(pictured && { cover: thumbnailVersion }) },
  };
}
