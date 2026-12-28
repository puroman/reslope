import { useEffect, useEffectEvent, useRef, useState, type AnchorHTMLAttributes, type ComponentType, type MouseEventHandler } from "react";
import { flushSync } from "react-dom";
import { Check, Upload } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import { cn } from "../cn";
import { Banner, Button, ButtonLink, Waiting } from "../design";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
import { nextPlace, type VersionPlace } from "../upload/use-upload";
import { usePhone } from "../use-phone";
import { answerInTime, call, inWords, OFFICIAL_CHANGED, useSiteData } from "./site-data";

const SOURCE_LABEL: Record<ReaderVersion["source"], string> = { upload: "Uploaded", edit: "Edited", fork: "Forked", rollback: "Restored", build: "Built" };
const smallText = "text-[13px]/[18px] font-normal text-muted-foreground sm:text-xs/4";
type Version = ReaderVersion & { number: number; actor?: { name: string | null; own: boolean } };
interface Versions { versions: Version[]; currentVersionId: string | null }

/** The versions this reader may open, newest first. Nothing is read until they are `wanted`.
    A list without the `open` version is from before it was made: it is read again, and `fresh` leaves it out. */
export function useVersions(slug: string, open: string, wanted: boolean, share?: string) {
  const { t, request } = useUi();
  const list = useSiteData<Versions>(request,
    wanted ? `/api/v1/artifacts/${encodeURIComponent(slug)}/versions?activity` : undefined, t("Could not load the versions."), { share, live: true });
  const { data, reload } = list, fresh = data?.versions.some(({ id }) => id === open) ? data : undefined;
  const stale = Boolean(data) && !fresh;
  useEffect(() => { if (stale) void reload(); }, [stale, open, reload]);
  return { ...list, fresh };
}

/** One list: a line opens its version. Below it, what this person may do with the one that is open. */
export default function VersionHistory({ slug, list: { fresh: data, error, reload, again }, expected = 3, selected, href, Link, onChoose, onUpload, uploading, onRestoring, onRestored, mayRestore }: {
  slug: string;
  list: ReturnType<typeof useVersions>;
  /** How many versions there are, as far as the page knows. */
  expected?: number;
  selected: string;
  href: (version: Version) => string;
  Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
  onChoose?: MouseEventHandler;
  onUpload?: (place: VersionPlace) => void;
  uploading?: boolean;
  /** Answers false while something on the page still has to be saved. Without it, nothing can be restored. */
  mayRestore?: () => boolean;
  /** The owner keeps the list open and the version in place meanwhile, or the answer would be lost. */
  onRestoring?: (restoring: boolean) => void;
  onRestored: (from: number) => void;
}) {
  const { t, locale, request } = useUi();
  const size = usePhone() ? "lg" : "md";
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const restoreButton = useRef<HTMLButtonElement>(null);
  /** While it was busy the button had to let go of the keyboard. */
  const refuse = (words: string) => {
    flushSync(() => { setBusy(false); setProblem(words); });
    onRestoring?.(false);
    restoreButton.current?.focus();
  };
  const versions = data?.versions ?? [], shown = versions.find(({ id }) => id === selected);
  const place = data && nextPlace(data);
  const older = shown && data?.currentVersionId && shown.id !== data.currentVersionId;
  const path = `/api/v1/artifacts/${encodeURIComponent(slug)}/versions?activity`;
  // The page of an older version keeps its list, which may be from long before this one opened.
  const opened = useEffectEvent(() => { if (data) void reload(); });
  useEffect(() => opened(), []);
  async function restore(version: Version) {
    if (!mayRestore?.()) return;
    setBusy(true);
    onRestoring?.(true);
    setProblem("");
    const list = await call<Versions>(request, path, "", { signal: answerInTime() }).catch(() => null);
    if (list?.currentVersionId && list.currentVersionId !== data?.currentVersionId) {
      await reload();
      return refuse(t("Version {n} was published meanwhile. Restore version {old} all the same?", { n: list.versions[0].number, old: version.number }));
    }
    const failure = await call(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/rollback`, t("Could not restore this version."), { method: "POST", body: { versionId: version.id }, signal: answerInTime() })
      .then(() => undefined, async (error: Error & { status?: number }) => {
        // Without a clear refusal the server may have restored it, and only its answer was lost. A second try would add one more version.
        const now = (error.status ?? 500) < 500 ? null : await call<Versions>(request, path, "", { signal: answerInTime() }).catch(() => null);
        const newest = now?.versions[0];
        const done = newest && newest.id === now.currentVersionId && newest.number === place?.number && newest.source === "rollback" && newest.actor?.own;
        return done ? undefined : inWords(error, t);
      });
    if (failure) {
      void reload();
      return refuse(failure);
    }
    setBusy(false);
    onRestoring?.(false);
    window.dispatchEvent(new Event(OFFICIAL_CHANGED));
    onRestored(version.number);
  }
  return <div className="version-list grid gap-3">
    {!data && !error && <Waiting rows={Math.min(expected, 7)} />}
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
    {problem ? <Banner tone="danger" announce="assertive">{problem}</Banner> : error && <Banner tone="danger" announce="assertive" again={again}>{inWords(error, t)}</Banner>}
    {!(error && !data) && (onUpload || (older && mayRestore)) && <div className="-mx-3 grid gap-2 border-t border-border px-3 pt-3 max-sm:-mx-5 max-sm:px-5">
      {older && mayRestore && <>
        <p className={cn("m-0", smallText)}>{t("This adds version {n}. The other versions stay.", { n: place?.number ?? "?" })}</p>
        <Button ref={restoreButton} size={size} variant="primary" disabled={busy} busy={busy} onClick={() => void restore(shown)}>{t("Restore version {n}", { n: shown.number })}</Button>
      </>}
      {onUpload && <Button size={size} disabled={busy || uploading || !place} onClick={() => onUpload(place!)}><Upload size={16} aria-hidden="true" />{t("Upload new version")}</Button>}
    </div>}
  </div>;
}
