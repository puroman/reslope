import { useState, useRef, useEffect, type ReactNode } from "react";
import { CircleAlert, MousePointerClick, Eye, Pencil, Copy, Loader2, TriangleAlert } from "lucide-react";
import type { EditorPicker, EditorVersion } from "@reslope/contracts/editor";
import { versionLabel, baseVersionUsable, fmtBytes } from "@reslope/contracts/editor/edit-base";
import { countText } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import { Banner, Panel, ButtonLink, Button, Chip } from "../design";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";
import { relTime } from "../rel-time";
import { requestFork } from "../reader/fork-data-dialog";
import { editorBar, editorBarLeft, editorMeta, editorTitle } from "./classes";
import { useEditorServices } from "./runtime";
import { withShareContext, presentationLink } from "./links";
import ViewerBrand from "./viewer-brand";
import { rememberEditToken } from "./edit-token";

const sources = { upload: "Uploaded", edit: "Edited", fork: "Forked", rollback: "Rolled back", build: "Built" };
const lede = "m-0 text-(--color-text-secondary)";
type Choices = EditorPicker & { shareToken?: string };

function useCopySite(slug: string) {
  const { request, navigate } = useEditorServices();
  const { t } = useUi();
  const [{ pending, failure }, setCopy] = useState<{ pending: boolean; failure?: string }>({ pending: false });
  async function duplicate() {
    setCopy({ pending: true });
    try {
      const { slug: destination, editToken } = await requestFork(request, slug);
      if (editToken) rememberEditToken(destination, editToken);
      navigate(`/s/${destination}/edit`);
    } catch (cause) {
      setCopy({ pending: false, failure: (cause instanceof Error && cause.message) || t("Failed to save a copy") });
    }
  }
  return { duplicate, failure, pending };
}

function alternative(title: string, hint: ReactNode, choices: ReactNode) {
  return <section className="grid gap-3">
    <div className="grid gap-1"><h2 className="m-0 text-base/6 font-semibold sm:text-[15px]/6">{title}</h2><p className={lede}>{hint}</p></div>
    {choices}
  </section>;
}

export default function VersionPicker({ slug, kind, title, notice, versions, currentEntry, currentVersionId, shareToken }: Choices) {
  const { t, locale, Link, path } = useUi();
  const { navigate } = useEditorServices();
  const { duplicate, pending, failure } = useCopySite(slug);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => primary.current?.focus(), []);

  function edit(id: string) {
    const url = `/s/${slug}/edit?version=${encodeURIComponent(id)}`;
    navigate(withShareContext(url));
  }
  function describe({ id, createdAt, source }: EditorVersion) {
    return { number: versionLabel(versions, id), time: relTime(createdAt, t, locale), action: t(sources[source] ?? source) };
  }
  function previous(version: EditorVersion) {
    const { id, entry, fileCount, byteSize } = version;
    const { number, time, action } = describe(version);
    const allowed = baseVersionUsable(version, currentEntry);
    const preview = path(presentationLink(slug, id, shareToken));
    return <div className="ver-row flex flex-row flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-card px-4 py-3 shadow-(--shadow-xs)" key={id}>
      <div className="grid min-w-48 flex-1 gap-0.5">
        <div className="flex items-center gap-2"><span className="ver-num text-base/6 font-medium tracking-(--tracking-tight) tabular-nums sm:text-sm/5">{number}</span><Chip>{action}</Chip></div>
        <div className={cn("flex flex-wrap items-center gap-1.5 text-muted-foreground", smallText)}>
          <span>{time}</span><span aria-hidden="true">·</span>
          <span>{countText(t, fileCount, "{n} file", "{n} files")}</span><span aria-hidden="true">·</span>
          <span>{fmtBytes(byteSize)}</span>
        </div>
      </div>
      {!allowed && <p className={cn("order-last m-0 basis-full text-warning-foreground", smallText)}>{t("Its entry file is {entry}, but the current version's is {currentEntry} — editing from it would write changes into a file that is never served, so it cannot be chosen.", { entry, currentEntry })}</p>}
      <div className="flex flex-wrap gap-1.5">
        <ButtonLink href={preview} rel="noreferrer" target="_blank" size="sm" variant="ghost"><Eye size={14} /> {t("Preview this version")}</ButtonLink>
        <Button size="sm" onClick={() => edit(id)} disabled={!allowed}><Pencil size={14} /> {t("Edit from this version")}</Button>
      </div>
    </div>;
  }

  const served = versions.find(({ id }) => id === currentVersionId);
  const alternatives = versions.filter(item => item !== served);
  const current = served && describe(served);
  return <div className="vp flex min-h-svh flex-col bg-background text-base/6 text-foreground sm:text-sm/5">
    <header className={editorBar}><div className={editorBarLeft}>
      <ButtonLink component={Link} href={`/s/${slug}`} className="editor-back flex-none" aria-label={t("Back to the viewer")} size="sm" variant="ghost"><ViewerBrand /></ButtonLink>
      <div title={title} className={editorTitle}>{title}</div>
      <span className={editorMeta}>{countText(t, versions.length, "{n} version", "{n} versions")}</span>
    </div></header>
    <div className="mx-auto grid w-full max-w-176 gap-8 px-4 pt-6 pb-10 sm:px-6 sm:pt-10 sm:pb-12">
      <div className="grid gap-2">
        <h1 className="vp-title m-0 text-2xl/8 font-semibold tracking-tight">{t("Which version do you want to edit from?")}</h1>
        <p className={lede}>{t("This site has {n} versions. By default you edit the current one; you can also start from an earlier version, or make an independent copy and edit that.", { n: versions.length })}</p>
      </div>
      {notice && <Banner tone="warning" announce="assertive" icon={<TriangleAlert size={16} />}>{t(notice)}</Banner>}
      {failure && <Banner tone="danger" announce="assertive" icon={<CircleAlert size={16} />}>{failure}</Banner>}
      <Panel className="flex flex-wrap items-center gap-4 bg-card">
        <div className="grid min-w-48 flex-1 gap-0.5">
          <b className="font-medium">{t("Edit the current version")}</b>
          <span className={cn("text-muted-foreground", smallText)}>{current ? [current.number, current.time, current.action].join(" · ") : t("The version currently being served")}</span>
        </div>
        <Button ref={primary} variant="primary" onClick={() => edit(currentVersionId)}><MousePointerClick size={14} /> {t("Start editing")}</Button>
      </Panel>
      {!!alternatives.length && alternative(t("Or start from an earlier version"), <>
        {t("Saving")} <b>{t("creates a new version on top of the current one")}</b>{t("; the earlier version itself is never rewritten — think of it as fetching the old content, changing a few words and saving it as the latest.")}
        {kind === "folder" && <> {t("This is a folder site: every file comes from the version you choose, not only the one you edit.")}</>}
      </>, <div className="vp-list grid gap-2">{alternatives.map(previous)}</div>)}
      {alternative(t("Or leave this site untouched"), <>
        {t("Duplicate it into an independent new site and edit that; the original does not change at all. The copy takes the")} <b>{t("current version")}</b> {t("(history is not carried over; the copy starts at v1) — to start from an earlier version, use \"Edit from this version\" above.")}
      </>, <div>
        <Button size="sm" disabled={pending} onClick={duplicate}>
          {pending ? <Loader2 className="spin" size={14} /> : <Copy size={14} />} {t("Make a copy and edit it")}
        </Button>
      </div>)}
    </div>
  </div>;
}
