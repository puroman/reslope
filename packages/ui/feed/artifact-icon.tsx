import { useState } from "react";
import { AppWindow, FileText, Folder } from "lucide-react";
import { participantTone, type FeedSite } from "@reslope/contracts/directory";
import { cn } from "../cn";
import { avatarTones } from "../design/avatar";
import { useUi } from "../runtime";

const kinds = { single: AppWindow, folder: Folder, document: FileText };

/** The picture an artifact names as its own, as the server drew it. Without one, the first letter of its title in a color that stays. The name stands beside it. */
export function ArtifactIcon({ slug, title, kind, iconVersion, className }: Pick<FeedSite, "slug" | "title" | "kind" | "iconVersion"> & { className?: string }) {
  const { path } = useUi();
  const [failed, setFailed] = useState<string>();
  const source = iconVersion && path(`/api/icons/${encodeURIComponent(slug)}?${new URLSearchParams({ v: iconVersion })}`);
  const shape = cn("artifact-icon grid size-5 flex-none place-items-center overflow-hidden rounded-md text-2xs font-semibold", className);
  if (source && failed !== source) return <span className={shape} aria-hidden="true">
    {/* The first answer may have failed before this page could listen. */}
    <img key={source} src={source} alt="" className="size-full object-contain" onError={() => setFailed(source)}
      ref={image => { if (image?.complete && !image.naturalWidth) setFailed(source); }} />
  </span>;
  const letter = title.match(/[\p{L}\p{N}]/u)?.[0], Kind = kinds[kind];
  return <span className={cn(shape, "text-(--color-on-avatar)", avatarTones[participantTone(slug)])} data-fallback aria-hidden="true">
    {letter ? letter.toLocaleUpperCase() : <Kind className="size-3/5!" />}
  </span>;
}
