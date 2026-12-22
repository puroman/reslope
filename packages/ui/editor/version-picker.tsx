import { useState, useRef, useEffect, type ReactNode } from "react";
import { History, MousePointerClick, Eye, Pencil, Copy, Loader2 } from "lucide-react";
import type { EditorPicker, EditorVersion } from "@reslope/contracts/editor";
import { versionLabel, baseVersionUsable, fmtBytes } from "@reslope/contracts/editor/edit-base";
import { countText } from "@reslope/contracts/i18n";
import { Panel, ButtonLink, Button, Chip } from "../design";
import { useUi } from "../runtime";
import { relTime } from "../rel-time";
import { requestFork } from "../reader/fork-data-dialog";
import { useEditorServices } from "./runtime";
import { withShareContext, presentationLink } from "./links";
import ViewerBrand from "./viewer-brand";
import { rememberEditToken } from "./edit-token";
import "./editor.css";

const sources = { upload: "Uploaded", edit: "Edited", fork: "Forked", rollback: "Rolled back", build: "Built" };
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
  return <section className="vp-section">
    <h2 className="vp-section-title">{title}</h2><p className="vp-hint">{hint}</p>{choices}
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
    return <div className="ver-row" key={id}>
      <div className="ver-row-head"><span className="ver-num">{number}</span><Chip>{action}</Chip></div>
      <div className="ver-row-meta">
        <span>{time}</span><span aria-hidden="true" className="dot" />
        <span>{countText(t, fileCount, "{n} file", "{n} files")}</span><span aria-hidden="true" className="dot" />
        <span>{fmtBytes(byteSize)}</span>
      </div>
      {!allowed && <p className="vp-row-warn">{t("Its entry file is {entry}, but the current version's is {currentEntry} — editing from it would write changes into a file that is never served, so it cannot be chosen.", { entry, currentEntry })}</p>}
      <div className="ver-row-actions">
        <ButtonLink href={preview} rel="noreferrer" target="_blank" size="sm" variant="ghost"><Eye size={14} /> {t("Preview this version")}</ButtonLink>
        <Button size="sm" onClick={() => edit(id)} disabled={!allowed}><Pencil size={14} /> {t("Edit from this version")}</Button>
      </div>
    </div>;
  }

  const served = versions.find(({ id }) => id === currentVersionId);
  const alternatives = versions.filter(item => item !== served);
  const current = served && describe(served);
  return <div className="vp">
    <header className="editor-bar"><div className="editor-bar-left">
      <ButtonLink component={Link} href={`/s/${slug}`} className="editor-back" aria-label={t("Back to the viewer")} size="sm" variant="ghost"><ViewerBrand /></ButtonLink>
      <div title={title} className="header-title">{title}</div>
      <span className="editor-meta">{countText(t, versions.length, "{n} version", "{n} versions")}</span>
    </div></header>
    <div className="vp-body">
      <div className="vp-head">
        <h1 className="vp-title"><History aria-hidden="true" size={16} /> {t("Which version do you want to edit from?")}</h1>
        <p className="vp-lede">{t("This site has {n} versions. By default you edit the current one; you can also start from an earlier version, or make an independent copy and edit that.", { n: versions.length })}</p>
      </div>
      {notice && <p role="alert" className="vp-notice">{t(notice)}</p>}
      {failure && <p role="alert" className="reader-error">{failure}</p>}
      <Panel className="vp-primary">
        <div className="vp-primary-text">
          <b>{t("Edit the current version")}</b>
          <span>{current ? [current.number, current.time, current.action].join(" · ") : t("The version currently being served")}</span>
        </div>
        <Button ref={primary} variant="primary" onClick={() => edit(currentVersionId)}><MousePointerClick size={14} /> {t("Start editing")}</Button>
      </Panel>
      {!!alternatives.length && alternative(t("Or start from an earlier version"), <>
        {t("Saving")} <b>{t("creates a new version on top of the current one")}</b>{t("; the earlier version itself is never rewritten — think of it as fetching the old content, changing a few words and saving it as the latest.")}
        {kind === "folder" && <> {t("This is a folder site: every file comes from the version you choose, not only the one you edit.")}</>}
      </>, <div className="vp-list">{alternatives.map(previous)}</div>)}
      {alternative(t("Or leave this site untouched"), <>
        {t("Duplicate it into an independent new site and edit that; the original does not change at all. The copy takes the")} <b>{t("current version")}</b> {t("(history is not carried over; the copy starts at v1) — to start from an earlier version, use \"Edit from this version\" above.")}
      </>, <div className="ver-row-actions">
        <Button size="sm" disabled={pending} onClick={duplicate}>
          {pending ? <Loader2 className="spin" size={14} /> : <Copy size={14} />} {t("Make a copy and edit it")}
        </Button>
      </div>)}
    </div>
  </div>;
}
