import { useState, type AnchorHTMLAttributes, type ComponentType } from "react";
import { Check, FileUp, Loader2 } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import { cn } from "../cn";
import { Banner, Button, ButtonLink } from "../design";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
import { call, OFFICIAL_CHANGED, useSiteData } from "./site-data";

const SOURCE_LABEL: Record<ReaderVersion["source"], string> = { upload: "Uploaded", edit: "Edited", fork: "Forked", rollback: "Restored", build: "Built" };
const smallText = "text-[13px]/[18px] font-normal text-muted-foreground sm:text-xs/4";
type Version = ReaderVersion & { number: number; actor?: { name: string | null; own: boolean } };

/** The versions this reader may open, newest first. Nothing is read until they are `wanted`. */
export function useVersions(slug: string, wanted: boolean, share?: string) {
  const { t, request } = useUi();
  return useSiteData<{ versions: Version[]; currentVersionId: string | null }>(request,
    wanted ? `/api/v1/artifacts/${encodeURIComponent(slug)}/versions?activity` : undefined, t("Failed to load"), { share, live: true });
}

/** One list: a line opens its version. Below it, what this person may do with the one that is open. */
export default function VersionHistory({ slug, list: { data, error }, selected, href, Link, onChoose, onUpload, onRestored, mayRestore }: {
  slug: string;
  list: ReturnType<typeof useVersions>;
  selected: string;
  href: (version: Version) => string;
  Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
  onChoose?: () => void;
  onUpload?: () => void;
  /** Answers false while something on the page still has to be saved. Without it, nothing can be restored. */
  mayRestore?: () => boolean;
  onRestored: (from: number, to: number) => void;
}) {
  const { t, locale, request } = useUi();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const versions = data?.versions ?? [], shown = versions.find(({ id }) => id === selected);
  const next = (versions[0]?.number ?? 0) + 1;
  const older = shown && data?.currentVersionId && shown.id !== data.currentVersionId;
  async function restore(version: Version) {
    if (!mayRestore?.()) return;
    setBusy(true);
    setProblem("");
    try {
      await call(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/rollback`, t("Failed to restore"), { method: "POST", body: { versionId: version.id } });
      window.dispatchEvent(new Event(OFFICIAL_CHANGED));
      onRestored(version.number, next);
    } catch (failure) { setProblem((failure as Error).message); }
    setBusy(false);
  }
  const failure = problem || error?.message;
  return <div className="version-list grid gap-3">
    {!data && !error && <p className={cn("m-0 flex items-center gap-2 px-2", smallText)} role="status"><Loader2 size={14} className="spin" /> {t("Loading…")}</p>}
    {versions.length > 0 && <div className="-mx-2 max-h-[min(24rem,50dvh)] overflow-y-auto overscroll-contain px-0.5 sm:-mx-1.5">
      {versions.map(version => <ButtonLink key={version.id} component={Link} variant="menu" className="ver-row py-1.5 aria-[current=true]:not-hover:bg-transparent" href={href(version)} onClick={onChoose}
        aria-current={version === shown ? "true" : undefined}>
        <span className="grid min-w-0 flex-1">
          <span className="flex items-center gap-2 font-medium tabular-nums">{t("Version {n}", { n: version.number })}
            {version.official && <span className={cn("ver-official", smallText, "text-success")}>{t("Official")}</span>}</span>
          <small className={cn("truncate", smallText)}>{[version.actor && (version.actor.own ? t("You") : version.actor.name), relTime(version.createdAt, t, locale), t(SOURCE_LABEL[version.source] ?? version.source)].filter(Boolean).join(" · ")}</small>
        </span>
        {version === shown && <Check size={16} aria-hidden="true" />}
      </ButtonLink>)}
    </div>}
    {failure && <Banner tone="danger" announce="assertive">{failure}</Banner>}
    {(onUpload || (older && mayRestore)) && <div className="-mx-3 grid gap-2 border-t border-border px-3 pt-3 max-sm:-mx-5 max-sm:px-5">
      {older && mayRestore && <>
        <p className={cn("m-0", smallText)}>{t("This adds version {n}. The other versions stay.", { n: next })}</p>
        <Button variant="primary" disabled={busy} onClick={() => void restore(shown)}>{busy && <Loader2 size={14} className="spin" aria-hidden="true" />}{t("Restore this version")}</Button>
      </>}
      {onUpload && <Button onClick={onUpload}><FileUp size={16} aria-hidden="true" />{t("Upload new version")}</Button>}
    </div>}
  </div>;
}
