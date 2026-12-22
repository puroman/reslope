import { Pin, X } from "lucide-react";
import { ArtifactStatusChip, artifactReferenceHref } from "./artifact-status";
import { useUi } from "../runtime";
import { Button } from "../design/button";
import { Chip } from "../design/chip";
import { Tooltip } from "../design/tooltip";
import type { CardSite, SiteAnchor } from "./model";
import "./feed.css";

export function PinnedStrip<T extends CardSite>({ items, SiteLink, onUnpin }: {
  items: readonly T[]; SiteLink: SiteAnchor; onUnpin: (site: T) => void;
}) {
  const { t } = useUi();
  if (!items.length) return null;
  return (
    <div className="lib-pinned" role="group" aria-label={t("Pinned")}>
      <Pin className="lib-pinned-icon" aria-hidden="true" />
      {items.map((site) => (
        <span key={site.slug} className="lib-pin">
          <SiteLink slug={site.slug} href={artifactReferenceHref(site.slug, site.status)} className="lib-pin-link" title={site.title}><Chip><span className="lib-pin-title">{site.title}</span></Chip></SiteLink>
          <ArtifactStatusChip status={site.status} />
          {/* Over the chip's end, shown on hover or keyboard focus: the chips never change size. */}
          <span className="lib-unpin-slot">
            <Tooltip label={t("Unpin artifact")}>
              <Button variant="ghost" size="xs" iconOnly compactTouch className="lib-unpin" aria-label={t("Unpin artifact")} onClick={() => onUnpin(site)}>
                <X aria-hidden="true" />
              </Button>
            </Tooltip>
          </span>
        </span>
      ))}
    </div>
  );
}
