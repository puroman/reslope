import type { ReactNode } from "react";
import { Folder } from "lucide-react";
import { Card } from "../design";
import { relTime, shortTime } from "../rel-time";
import { useUi } from "../runtime";
import { artifactReferenceHref } from "./artifact-status";
import type { FeedView } from "./controls";
import { Caption } from "./feed-list";
import Cover from "./cover";
import type { CardSite, SiteAnchor } from "./model";
import ProgressivePreview from "./progressive-preview";
import { ArtifactPicture } from "./tile";

/** A collection is the card of an artifact with a pile in place of the picture. `items` are the newest ones that the page knows. */
export function CollectionCard({ folder: { id, name, count = 0 }, items, layout, SiteLink, actions }: {
  folder: { id: string; name: string; count?: number }; items: CardSite[]; layout?: FeedView; SiteLink: SiteAnchor; actions?: ReactNode;
}) {
  const { t, locale } = useUi(), [first, ...rest] = items;
  /** As many sheets as there are artifacts, up to three. Little of these shows, so none loads its page for a picture. */
  const behind = [0, 1].slice(0, Math.max(0, count - 1)).map(place => rest[place] && <ProgressivePreview key={rest[place].slug} site={rest[place]} src="" />);
  const size = count === 1 ? t("1 artifact") : t("{count} artifacts", { count });
  return <div className="lib-card min-w-0">
    <Card title={name} layout={layout === "table" ? "list" : "grid"} actions={actions} behind={behind} cover={first ? <ArtifactPicture site={first} reference={artifactReferenceHref(first.slug, first.status)} /> : <Cover site={{ kind: "folder", title: name }} />}
      renderLink={link => <SiteLink {...link} href={"/?" + new URLSearchParams({ folder: id })} slug={id} aria-label={t("Open {title}", { title: name })} />}
      meta={<Caption view={layout} icon={<Folder className="size-3.5 flex-none" aria-hidden="true" />} who={size}
        when={first?.updatedAt && relTime(first.updatedAt, t, locale)} short={first?.updatedAt && shortTime(first.updatedAt, t, locale)} />} />
  </div>;
}
