import { Pin, X } from "lucide-react";
import { ArtifactStatusChip, artifactReferenceHref, OfficialMark } from "./artifact-status";
import { brandIcon } from "./classes";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { Button } from "../design/button";
import { Chip } from "../design/chip";
import { focusRing, touchLink } from "../design/control-classes";
import { Tooltip } from "../design/tooltip";
import type { CardSite, SiteAnchor } from "./model";

const unpinSlot = cn(
  "pointer-events-none absolute inset-y-0 end-0 flex items-center overflow-hidden has-focus-visible:overflow-visible rounded-e-md bg-linear-to-r from-transparent to-accent to-[12px] ps-3 opacity-0",
  "transition-opacity duration-(--duration-instant) ease-linear peer-hover/link:to-(--color-bg-active) peer-focus-visible/link:to-(--color-bg-active)",
  "group-focus-within/pin:pointer-events-auto group-focus-within/pin:opacity-100 group-hover/pin:pointer-events-auto group-hover/pin:opacity-100",
);

export function PinnedStrip<T extends CardSite>({ items, SiteLink, onUnpin }: {
  items: readonly T[]; SiteLink: SiteAnchor; onUnpin: (site: T) => void;
}) {
  const { t } = useUi();
  if (!items.length) return null;
  return (
    <div className="lib-pinned flex flex-wrap items-center gap-1.5 px-6 pt-4 max-sm:px-4" role="group" aria-label={t("Pinned")}>
      <Pin className={cn("fill-current", brandIcon)} aria-hidden="true" />
      {items.map((site) => (
        <span key={site.slug} className="lib-pin group/pin relative inline-flex max-w-60 min-w-0 items-center gap-1">
          <SiteLink slug={site.slug} href={artifactReferenceHref(site.slug, site.status)} className={cn("lib-pin-link peer/link inline-flex min-w-0 rounded-md no-underline", focusRing, touchLink)} title={site.title}><Chip><span className="truncate">{site.title}</span></Chip></SiteLink>
          <ArtifactStatusChip status={site.status} showOfficial={false} /><OfficialMark status={site.status} />
          {/* Over the chip's end, shown on hover or keyboard focus: the chips never change size. */}
          <span className={unpinSlot}>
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
