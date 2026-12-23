import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ArrowLeft, Code2, Copy, ExternalLink, Eye, FileCode2, History, Loader2, Lock, MousePointerClick, Save } from "lucide-react";
import type { EditorSource } from "@reslope/contracts/editor";
import { withConnectSrcMeta, withPreviewRuntime } from "@reslope/contracts/editor/preview-policy";
import { previewTarget } from "../comments/anchored-workspace";
import { Button, ButtonLink, Pressable, Textarea, useConfirm } from "../design";
import MoreMenu from "../more-menu";
import { ForkDataDialog, requestFork, type ForkResult } from "../reader/fork-data-dialog";
import SiteDownload from "../reader/site-download";
import { useUi } from "../runtime";
import { rememberEditToken, useEditorToken } from "./edit-token";
import { indentSource, writeFile } from "./editing";
import { presentationLink, withShareContext } from "./links";
import { useEditorServices } from "./runtime";
import ViewerBrand from "./viewer-brand";
import VisualEditor, { type VisualEditorState } from "./visual-editor";
import "./editor.css";

/** Edits one version of a site, in the page itself or in its source. Every save makes a new version. */
export default function Editor(props: EditorSource & { shareToken?: string }) {
  const { slug, title, kind, entry, files, canEdit, shareToken, dataRuntime } = props;
  const { navigate, request, replaceUrl, bindPreviewData } = useEditorServices();
  const { t, path: appPath, Link } = useUi();
  const { confirm } = useConfirm();
  const { token, resolved } = useEditorToken(slug, request, replaceUrl);

  const editable = files.filter(file => file.editable), entryFile = editable.find(file => file.path === entry);
  const canVisual = !!entryFile?.content.trim() && /\.html?$/i.test(entry);
  const [visual, setVisual] = useState(canVisual);
  const [selected, setSelected] = useState((entryFile ?? editable[0])?.path ?? entry);
  const [saved, setSaved] = useState<Record<string, string>>(() => Object.fromEntries(files.map(file => [file.path, file.content])));
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [latestId, setLatestId] = useState(props.latestVersionId);
  const [baseVersion, setBaseVersion] = useState(props.baseVersion);
  const [saves, setSaves] = useState(0);
  const [writing, setWriting] = useState(false);
  const [forking, setForking] = useState(false);
  const [forkDialog, setForkDialog] = useState(false);
  const [page, setPage] = useState<VisualEditorState | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const versionId = baseVersion?.id ?? latestId;
  const isDirty = (path: string) => path in drafts && drafts[path] !== saved[path];
  const text = drafts[selected] ?? saved[selected] ?? "";
  const unsaved = !!page?.dirty || Object.keys(drafts).some(isDirty);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 3200);
  }, []);
  const flashError = (failure: unknown, fallback: string) => flash(failure instanceof Error && failure.message || fallback);

  const leaving = useRef(false);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => { if (!leaving.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // Typing done while the save is under way stays in `drafts`, so it still counts as unsaved.
  const write = useCallback(async (path: string, content: string, method?: "visual") => {
    const id = await writeFile(request, {
      slug, token, content, method, expected: latestId, baseVersionId: baseVersion?.id, ...(kind === "folder" && { path }),
    }, t);
    setSaved(before => ({ ...before, [path]: content }));
    if (id) setLatestId(id);
    setBaseVersion(undefined);
    setSaves(count => count + 1);
    flash(t("Saved · A new version was created"));
  }, [request, slug, token, latestId, baseVersion, kind, t, flash]);
  const saveVisual = useCallback((content: string) => write(entry, content, "visual"), [write, entry]);

  async function saveSource() {
    if (writing || !isDirty(selected)) return;
    setWriting(true);
    await write(selected, text).catch(failure => flashError(failure, t("Save failed")));
    setWriting(false);
  }

  async function openVisual() {
    if (isDirty(entry) && !await confirm({ title: t("“{entry}” has unsaved source changes, and they will not carry over to visual editing. Discard the changes to this one file and continue? (Unsaved changes in other files are kept)", { entry }) })) return;
    setDrafts(({ [entry]: _discarded, ...others }) => others);
    setVisual(true);
  }
  async function openSource() {
    if (page?.dirty && !await confirm({ title: t("Visual editing has unsaved changes; switching to source will discard them. Continue?") })) return;
    setVisual(false);
  }
  const fallBack = useCallback((reason: string) => { setVisual(false); flash(reason); }, [flash]);

  const forkRequest = useCallback<typeof fetch>((input, init) => {
    const headers = new Headers(init?.headers);
    if (token) headers.set("x-edit-token", token);
    return request(input, { ...init, headers });
  }, [request, token]);
  function openFork({ slug: copy, editToken }: ForkResult) {
    if (editToken) rememberEditToken(copy, editToken);
    flash(t("Saved as a new site"));
    leaving.current = true;
    setForkDialog(false);
    navigate(`/s/${copy}/edit`);
  }
  async function fork() {
    if (unsaved && !await confirm({ title: t("There are unsaved changes. Save as new site only includes the saved version; unsaved content will not be in the copy. Continue?") })) return;
    if (props.forkData) return setForkDialog(true);
    setForking(true);
    try { openFork(await requestFork(forkRequest, slug)); } catch (failure) {
      flashError(failure, t("Save as new site failed"));
      setForking(false);
    }
  }

  async function guardLeave(event: MouseEvent<HTMLAnchorElement>) {
    if (!unsaved || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const { href } = event.currentTarget;
    if (!await confirm({ title: t("There are unsaved changes that will be lost if you leave. Go back anyway?") })) return;
    leaving.current = true;
    window.location.assign(href);
  }

  const toastLine = <div className={`toast${toast ? " show" : ""}`} role="status" aria-live="polite">{toast}</div>;
  const icon = (Icon: typeof Save, spinning: boolean) => spinning ? <Loader2 size={14} className="spin" /> : <Icon size={14} aria-hidden="true" />;
  const heading = <>
    <ButtonLink component={Link} variant="ghost" size="sm" className="editor-back" href={`/s/${slug}`} aria-label={t("Back to viewer")} onClick={guardLeave}><ViewerBrand /></ButtonLink>
    <div className="header-title" title={title}>{title}</div>
  </>;

  // Only the server decides who may edit. A token this browser holds opens nothing here.
  if (!canEdit) return (
    <div className="editor">
      <header className="editor-bar"><div className="editor-bar-left">{heading}</div></header>
      <div className="editor-note">
        <Lock size={20} />
        <p>{t("You do not have edit access to this site (an editable link is required).")}<br />{t("Viewing is open, but only the site owner or someone holding an editable link can change it.")}</p>
        <div className="locked-actions">
          <ButtonLink component={Link} variant="primary" size="sm" href={`/s/${slug}`}><ArrowLeft size={14} /> {t("Back to viewer")}</ButtonLink>
          <Button variant="ghost" size="sm" type="button" onClick={fork} disabled={forking} title={t("Copy into a new site that you own and can edit")}>
            {icon(Copy, forking)} {t("Save as my editable copy")}
          </Button>
        </div>
      </div>
      {toastLine}
    </div>
  );

  const label = baseVersion?.label ?? "", saving = visual ? !!page?.busy : writing;
  const newTab = { href: appPath(presentationLink(slug, versionId, shareToken)), target: "_blank", rel: "noreferrer" };
  return (
    <div className="editor" onKeyDown={event => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void saveSource();
    }}>
      <header className="editor-bar">
        <div className="editor-bar-left">
          {heading}
          {props.officialBase && <span className="official-pill">{t("Based on an official version; the original stays unchanged")}</span>}
          <span className="editor-meta" title={baseVersion ? t("All files come from {label}; saving creates a new latest version", { label }) : latestId}>
            {baseVersion ? <><History size={14} aria-hidden="true" /> {t("Based on {label}", { label })}</>
              : t("Editing version {version}", { version: latestId.length > 14 ? `${latestId.slice(0, 12)}…` : latestId })}
          </span>
          {!visual && kind === "folder" && <span className="editor-meta">{selected}</span>}
        </div>

        {visual && (
          <div className="ve-mode" role="group" aria-label={t("Edit / Preview")}>
            <Button variant="ghost" size="sm" type="button" aria-pressed={!page?.previewing} disabled={!page?.ready} onClick={() => page?.togglePreview(false)}>
              <MousePointerClick size={14} aria-hidden="true" /> {t("Edit")}
            </Button>
            <Button variant="ghost" size="sm" type="button" aria-pressed={!!page?.previewing} disabled={!page?.ready} onClick={() => page?.togglePreview(true)}
              title={t("Hand the page back to the artifact in place: its own keys, clicks, and controls come back; unsaved changes are kept")}>
              <Eye size={14} aria-hidden="true" /> {t("Preview")}
            </Button>
          </div>
        )}

        <div className="editor-bar-right">
          {unsaved && <span className="ve-pill"><span className="dirty-dot" aria-hidden="true" />{t("Unsaved")}</span>}
          {/* Not during a save: the other view would start from text that is about to be replaced. */}
          {visual ? (
            <Button variant="ghost" size="sm" className="ve-secondary" type="button" onClick={openSource} disabled={saving} title={t("Advanced: edit the HTML source directly (for styles, scripts, and other files)")}>
              <Code2 size={14} /> {t("Edit source")}
            </Button>
          ) : canVisual && (
            <Button variant="ghost" size="sm" className="ve-secondary" type="button" onClick={openVisual} disabled={saving} title={t("Back to visual editing, where you double-click text to change it")}>
              <MousePointerClick size={14} /> {t("Edit visually")}
            </Button>
          )}
          <ButtonLink variant="ghost" size="sm" iconOnly className="editor-external" aria-label={t("Open in new tab")} {...newTab}><ExternalLink size={16} aria-hidden="true" /></ButtonLink>
          <MoreMenu label={t("More")} catalogue iconOnly>
            <SiteDownload request={request} slug={slug} editToken={token} versionId={versionId} />
            <ButtonLink role="menuitem" variant="menu" className="reader-menu-action editor-menu-external" title={t("Open the artifact itself in a new tab")} {...newTab}>
              <ExternalLink size={14} aria-hidden="true" /> {t("Open in new tab")}
            </ButtonLink>
            <Button role="menuitem" variant="menu" className="reader-menu-action" type="button" onClick={fork} disabled={forking} title={t("Copy into a separate new site")}>
              {icon(Copy, forking)} {t("Save as new site")}
            </Button>
            {forkDialog && <ForkDataDialog slug={slug} title={title} versionId={versionId} request={forkRequest}
              onCreated={openFork} onClose={() => setForkDialog(false)}
              restoreFocus={() => document.querySelector<HTMLButtonElement>(".editor-bar-right .more-button")} />}
            {props.canPickVersion && (
              <ButtonLink component={Link} role="menuitem" variant="menu" className="reader-menu-action" href={withShareContext(`/s/${slug}/edit?pick=1`)} onClick={guardLeave} title={t("Back to version selection: pick a different base version, or make a copy and edit that")}>
                <History size={14} aria-hidden="true" /> {t("Switch version")}
              </ButtonLink>
            )}
          </MoreMenu>
          <Button data-ui-action="update" variant="primary" size="md" type="button" onClick={visual ? page?.save : saveSource}
            disabled={saving || (visual ? !page?.dirty || !page.ready : !isDirty(selected))}>
            {icon(Save, saving)} {t("Save new version")}
          </Button>
        </div>
      </header>

      {visual ? (
        <VisualEditor slug={slug} versionId={latestId} baseVersionId={baseVersion?.id} readerBinding={dataRuntime?.binding} source={saved[entry]}
          editToken={token} tokenResolved={resolved} onSave={saveVisual} onFallback={fallBack} onState={setPage} />
      ) : <>
        <div className="editor-subbar">
          <span className="editor-hint">
            {baseVersion
              ? t("All files come from earlier version {label}. Saving creates a new latest version; {label} and the official version remain unchanged.", { label })
              : t("Saving creates a new immutable version; earlier versions stay unchanged.")}
          </span>
        </div>
        {kind === "folder" && (
          <div className="editor-filelist" aria-label={t("Choose a file to edit")}>
            {files.map(({ path, editable }) => (
              <Pressable key={path} type="button" aria-pressed={selected === path} disabled={!editable} onClick={() => setSelected(path)}
                title={editable ? path : t("{path} (binary or too large, not editable)", { path })}>
                {path}{isDirty(path) ? " •" : ""}
              </Pressable>
            ))}
          </div>
        )}
        {!editable.length ? (
          <div className="editor-note">
            <FileCode2 size={20} />
            <p>{t("This site has no text files that can be edited online. Re-upload it from the home page to update it.")}</p>
          </div>
        ) : (
          <div className="editor-body">
            <div className="editor-pane">
              <div className="editor-pane-head"><span className="micro">{t("Source · {path}", { path: selected })}</span></div>
              <SourceText value={text} onChange={value => setDrafts(before => ({ ...before, [selected]: value }))} />
            </div>
            <div className="editor-pane">
              <div className="editor-pane-head">
                <span className="micro">{t("Live preview")}</span>
                {kind === "folder" && <span className="micro">{t("Saved version")}</span>}
              </div>
              <SourcePreview key={kind === "single" ? versionId : saves} bind={bindPreviewData} versionId={versionId}
                {...(kind === "single"
                  ? { title: t("Live preview"), html: text, runtime: dataRuntime?.bootstrap, connectSrc: props.connectSrc }
                  : { title: t("Site preview"), src: appPath(`${previewTarget(slug, versionId, "", shareToken, dataRuntime?.binding)}&r=${saves}`) })} />
            </div>
          </div>
        )}
      </>}
      {toastLine}
    </div>
  );
}

function SourceText({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const area = useRef<HTMLTextAreaElement>(null), caret = useRef<[number, number] | null>(null);
  // Setting the value moves the caret to the end, so put it back where the indent left it.
  useLayoutEffect(() => {
    if (caret.current) area.current?.setSelectionRange(...caret.current);
    caret.current = null;
  }, [value]);
  function indent(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Tab") return;
    event.preventDefault();
    const { selectionStart, selectionEnd } = event.currentTarget;
    const next = indentSource(value, selectionStart, selectionEnd, event.shiftKey);
    caret.current = [next.start, next.end];
    onChange(next.value);
  }
  return <Textarea ref={area} className="editor-textarea" value={value} spellCheck={false} onKeyDown={indent} onChange={event => onChange(event.target.value)} />;
}

/** A single page is shown as it is typed. A folder is shown as last saved, because its files load each other. */
function SourcePreview({ title, bind, versionId, src, html = "", runtime, connectSrc = [] }: {
  title: string; versionId: string; src?: string; html?: string; runtime?: string; connectSrc?: string[];
  bind: ReturnType<typeof useEditorServices>["bindPreviewData"];
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState(html);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(html), 400);
    return () => window.clearTimeout(timer);
  }, [html]);
  useLayoutEffect(() => frame.current ? bind(frame.current, versionId) : undefined, [bind, versionId]);
  return <iframe ref={frame} className="editor-preview" title={title}
    {...(src ? { src } : { srcDoc: withConnectSrcMeta(withPreviewRuntime(shown, runtime), connectSrc) })}
    sandbox={`allow-scripts allow-forms allow-modals allow-popups${src ? " allow-downloads" : ""}`} />;
}
