import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ArrowLeft, Code2, Copy, ExternalLink, Eye, FileCode2, History, Loader2, Lock, MousePointerClick, Save } from "lucide-react";
import type { EditorSource } from "@reslope/contracts/editor";
import { withConnectSrcMeta, withPreviewRuntime } from "@reslope/contracts/editor/preview-policy";
import { previewTarget } from "../comments/anchored-workspace";
import { cn } from "../cn";
import { Button, ButtonLink, Chip, Textarea, useConfirm } from "../design";
import { overlaySurface, smallText } from "../design/overlay";
import MoreMenu from "../more-menu";
import { ForkDataDialog, requestFork, type ForkResult } from "../reader/fork-data-dialog";
import SiteDownload from "../reader/site-download";
import { useUi } from "../runtime";
import { editorBar, editorBarLeft, editorMeta, editorTitle } from "./classes";
import { rememberEditToken, useEditorToken } from "./edit-token";
import { indentSource, writeFile } from "./editing";
import { HtmlFrame } from "./html-frame";
import { presentationLink, withShareContext } from "./links";
import { useEditorServices } from "./runtime";
import ViewerBrand from "./viewer-brand";
import VisualEditor, { type VisualEditorState } from "./visual-editor";

const editorClass = "editor flex h-svh flex-col bg-background text-base/6 text-foreground sm:text-sm/5";
const noteClass = "grid flex-1 place-content-center justify-items-center gap-4 p-8 text-center text-(--color-text-secondary) [&>svg]:text-muted-foreground";
/* Looks like Segmented, but these are two buttons that the page itself answers. */
const modeButton = "min-h-7 rounded-md px-2 text-(--color-text-secondary) hover:text-foreground aria-pressed:bg-card aria-pressed:shadow-xs sm:min-h-6 dark:aria-pressed:bg-input max-sm:[&>svg]:hidden!";
const paneClass = "editor-pane flex min-h-0 min-w-0 flex-col";
const paneHead = cn("flex justify-between gap-2 border-b border-border px-4 py-2 font-medium text-(--color-text-secondary)", smallText);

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

  const toastLine = <div role="status" aria-live="polite" className={cn("editor-toast pointer-events-none fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-(--layer-toast) mx-auto w-max max-w-[calc(100%-2rem)] px-3 py-2.5 font-medium wrap-anywhere transition-[opacity,translate] duration-(--duration-slow) ease-(--ease-out) motion-reduce:transition-none",
    overlaySurface, !toast && "translate-y-2 opacity-0")}>{toast}</div>;
  const icon = (Icon: typeof Save, spinning: boolean) => spinning ? <Loader2 size={16} className="spin" /> : <Icon size={16} aria-hidden="true" />;
  const heading = <>
    <ButtonLink component={Link} variant="ghost" size="sm" className="editor-back flex-none" href={`/s/${slug}`} aria-label={t("Back to viewer")} onClick={guardLeave}><ViewerBrand /></ButtonLink>
    <div className={editorTitle} title={title}>{title}</div>
  </>;

  // Only the server decides who may edit. A token this browser holds opens nothing here.
  if (!canEdit) return (
    <div className={editorClass}>
      <header className={editorBar}><div className={editorBarLeft}>{heading}</div></header>
      <div className={noteClass}>
        <Lock size={20} aria-hidden="true" />
        <p className="m-0">{t("You do not have edit access to this site (an editable link is required).")}<br />{t("Viewing is open, but only the site owner or someone holding an editable link can change it.")}</p>
        <div className="flex flex-wrap justify-center gap-2">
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
    <div className={editorClass} onKeyDown={event => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void saveSource();
    }}>
      <header className={editorBar}>
        <div className={editorBarLeft}>
          {heading}
          {props.officialBase && <Chip className="min-w-0 shrink-[4] bg-(--color-accent-subtle) text-foreground" title={t("Based on an official version; the original stays unchanged")}>
            <span className="truncate">{t("Based on an official version; the original stays unchanged")}</span>
          </Chip>}
          <span className={editorMeta} title={baseVersion ? t("All files come from {label}; saving creates a new latest version", { label }) : latestId}>
            {baseVersion && <History size={14} className="flex-none" aria-hidden="true" />}
            <span className="truncate">{baseVersion ? t("Based on {label}", { label })
              : t("Editing version {version}", { version: latestId.length > 14 ? `${latestId.slice(0, 12)}…` : latestId })}</span>
          </span>
          {!visual && kind === "folder" && <span className={editorMeta}><span className="truncate">{selected}</span></span>}
        </div>

        {visual && (
          <div className="ve-mode flex flex-none gap-0.5 rounded-lg bg-accent p-0.5 sm:col-start-2" role="group" aria-label={t("Edit / Preview")}>
            <Button variant="ghost" size="xs" className={modeButton} type="button" aria-pressed={!page?.previewing} disabled={!page?.ready} onClick={() => page?.togglePreview(false)}>
              <MousePointerClick size={14} aria-hidden="true" /> {t("Edit")}
            </Button>
            <Button variant="ghost" size="xs" className={modeButton} type="button" aria-pressed={!!page?.previewing} disabled={!page?.ready} onClick={() => page?.togglePreview(true)}
              title={t("Hand the page back to the artifact in place: its own keys, clicks, and controls come back; unsaved changes are kept")}>
              <Eye size={14} aria-hidden="true" /> {t("Preview")}
            </Button>
          </div>
        )}

        <div className="editor-bar-right ms-auto flex flex-wrap items-center justify-end gap-1 sm:col-start-3">
          {unsaved && <Chip tone="warning" className="ve-pill font-medium max-sm:min-h-0 max-sm:bg-transparent! max-sm:p-1">
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" /><span className="max-sm:sr-only">{t("Unsaved")}</span>
          </Chip>}
          {/* Not during a save: the other view would start from text that is about to be replaced. */}
          {visual ? (
            <Button variant="ghost" size="sm" className="ve-secondary" type="button" onClick={openSource} disabled={saving} title={t("Advanced: edit the HTML source directly (for styles, scripts, and other files)")}>
              <Code2 size={16} aria-hidden="true" /> <span className="max-sm:sr-only">{t("Edit source")}</span>
            </Button>
          ) : canVisual && (
            <Button variant="ghost" size="sm" className="ve-secondary" type="button" onClick={openVisual} disabled={saving} title={t("Back to visual editing, where you double-click text to change it")}>
              <MousePointerClick size={16} aria-hidden="true" /> {t("Edit visually")}
            </Button>
          )}
          <ButtonLink variant="ghost" size="sm" iconOnly className="editor-external max-sm:hidden" aria-label={t("Open in new tab")} {...newTab}><ExternalLink size={16} aria-hidden="true" /></ButtonLink>
          <MoreMenu label={t("More")} catalogue iconOnly>
            <SiteDownload request={request} slug={slug} editToken={token} versionId={versionId} />
            <ButtonLink role="menuitem" variant="menu" className="sm:hidden" title={t("Open the artifact itself in a new tab")} {...newTab}>
              <ExternalLink size={14} aria-hidden="true" /> {t("Open in new tab")}
            </ButtonLink>
            <Button role="menuitem" variant="menu" type="button" onClick={fork} disabled={forking} title={t("Copy into a separate new site")}>
              {forking ? <Loader2 size={14} className="spin" /> : <Copy size={14} aria-hidden="true" />} {t("Save as new site")}
            </Button>
            {forkDialog && <ForkDataDialog slug={slug} title={title} versionId={versionId} request={forkRequest}
              onCreated={openFork} onClose={() => setForkDialog(false)}
              restoreFocus={() => document.querySelector<HTMLButtonElement>(".editor-bar-right .more-button")} />}
            {props.canPickVersion && (
              <ButtonLink component={Link} role="menuitem" variant="menu" href={withShareContext(`/s/${slug}/edit?pick=1`)} onClick={guardLeave} title={t("Back to version selection: pick a different base version, or make a copy and edit that")}>
                <History size={14} aria-hidden="true" /> {t("Switch version")}
              </ButtonLink>
            )}
          </MoreMenu>
          <Button data-ui-action="update" variant="primary" size="sm" className="max-sm:[&>svg:not(.spin)]:hidden!" type="button" onClick={visual ? page?.save : saveSource}
            disabled={saving || (visual ? !page?.dirty || !page.ready : !isDirty(selected))}>
            {icon(Save, saving)} {t("Save new version")}
          </Button>
        </div>
      </header>

      {visual ? (
        <VisualEditor slug={slug} versionId={latestId} baseVersionId={baseVersion?.id} readerBinding={dataRuntime?.binding} source={saved[entry]}
          editToken={token} tokenResolved={resolved} onSave={saveVisual} onFallback={fallBack} onState={setPage} />
      ) : <>
        <div className={cn("border-b border-border px-4 py-2 text-(--color-text-secondary)", smallText)}>
          <span>
            {baseVersion
              ? t("All files come from earlier version {label}. Saving creates a new latest version; {label} and the official version remain unchanged.", { label })
              : t("Saving creates a new immutable version; earlier versions stay unchanged.")}
          </span>
        </div>
        {kind === "folder" && (
          <div className="editor-filelist flex flex-wrap gap-1 border-b border-border px-3 py-2" aria-label={t("Choose a file to edit")}>
            {files.map(({ path, editable }) => (
              <Button key={path} variant="ghost" size="xs" className="font-mono font-normal whitespace-normal wrap-anywhere text-(--color-text-secondary)" type="button" aria-pressed={selected === path} disabled={!editable} onClick={() => setSelected(path)}
                title={editable ? path : t("{path} (binary or too large, not editable)", { path })}>
                {path}{isDirty(path) ? " •" : ""}
              </Button>
            ))}
          </div>
        )}
        {!editable.length ? (
          <div className={noteClass}>
            <FileCode2 size={20} aria-hidden="true" />
            <p className="m-0">{t("This site has no text files that can be edited online. Re-upload it from the home page to update it.")}</p>
          </div>
        ) : (
          <div className="editor-body grid min-h-0 flex-1 grid-rows-2 sm:grid-cols-2 sm:grid-rows-1">
            <div className={paneClass}>
              <div className={paneHead}><span className="min-w-0 truncate">{t("Source · {path}", { path: selected })}</span></div>
              <SourceText value={text} onChange={value => setDrafts(before => ({ ...before, [selected]: value }))} />
            </div>
            <div className={cn(paneClass, "border-border max-sm:border-t sm:border-s")}>
              <div className={paneHead}>
                <span>{t("Live preview")}</span>
                {kind === "folder" && <span>{t("Saved version")}</span>}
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
  return <Textarea ref={area} code className="editor-textarea min-h-0 flex-1 resize-none rounded-none border-0 bg-card p-4 inset-shadow-none [tab-size:2] focus:outline-2 focus:-outline-offset-2 sm:min-h-0 dark:bg-card dark:inset-shadow-none" value={value} spellCheck={false} onKeyDown={indent} onChange={event => onChange(event.target.value)} />;
}

/** A single page is shown as it is typed. A folder is shown as last saved, because its files load each other. */
function SourcePreview({ title, bind, versionId, src, html = "", runtime, connectSrc = [] }: {
  title: string; versionId: string; src?: string; html?: string; runtime?: string; connectSrc?: string[];
  bind: ReturnType<typeof useEditorServices>["bindPreviewData"];
}) {
  // The desktop build makes a new frame for each text, so the binding follows the element.
  const bound = useCallback((frame: HTMLIFrameElement | null) => frame ? bind(frame, versionId) : undefined, [bind, versionId]);
  const [shown, setShown] = useState(html);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(html), 400);
    return () => window.clearTimeout(timer);
  }, [html]);
  const common = { ref: bound, title, className: "editor-preview min-h-0 w-full flex-1 border-0 bg-(--color-preview-light)" };
  const sandbox = "allow-scripts allow-forms allow-modals allow-popups";
  return src ? <iframe {...common} src={src} sandbox={sandbox + " allow-downloads"} />
    : <HtmlFrame {...common} html={withConnectSrcMeta(withPreviewRuntime(shown, runtime), connectSrc)} sandbox={sandbox} />;
}
