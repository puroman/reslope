import { useCallback, useId, useMemo, useState, type RefObject } from "react";
import { Files } from "lucide-react";
import { createArtifactClient, type TemplateSource } from "@reslope/client";
import { cleanName } from "@reslope/contracts/names";
import type { TemplateDetail } from "@reslope/contracts/templates";
import { browserRandomId } from "@reslope/ui/browser-random-id";
import { Banner, Button, Checkbox, Dialog, Field, Input, Segmented, Textarea, useConfirm } from "@reslope/ui/design";
import { pageFetch } from "@reslope/ui/page-account";
import { useUi } from "@reslope/ui/runtime";
import { copyNotice, privateNotice, reviewFile, sharingWarning, useTemplateRead, useTemplateWrite } from "@reslope/ui/templates/model";
import { fmtBytes } from "@reslope/ui/upload/core/files";

/** Only for the browser, because the server has no address of its own page. As with the feed, the current page account signs every write. */
export const templatesClient = (path: (to: string) => string) => createArtifactClient({
  baseUrl: new URL(path("/"), window.location.origin).href,
  fetch: (url, init) => pageFetch(String(url), init),
}).templates;
export function useTemplates() {
  const { path } = useUi();
  return useMemo(() => templatesClient(path), [path]);
}

export function Inventory({ item }: { item: TemplateDetail }) {
  const { t } = useUi();
  return <div className="grid gap-2 rounded-xl border border-border bg-muted p-3 text-sm wrap-anywhere">
    <div className="flex items-center gap-2 font-medium">
      <Files aria-hidden="true" />{item.fileCount === 1 ? t("1 file") : t("{count} files", { count: item.fileCount })} · {fmtBytes(item.byteSize)}
    </div>
    <ul tabIndex={0} className="m-0 grid max-h-32 list-none gap-1 overflow-auto p-0 font-mono text-[13px]/5" aria-label={t("Included files")}>
      {item.files.map(file => {
        const { name, escaped } = reviewFile(file, cleanName);
        return <li key={file}>
          <bdi>{name || t("Hidden filename")}</bdi>
          {escaped !== undefined && <div className="text-destructive">
            <span className="font-sans">{t("Check this filename for hidden or unusual characters.")}</span> <bdi dir="ltr">{escaped}</bdi>
          </div>}
        </li>;
      })}
    </ul>
  </div>;
}

type EditorProps = {
  close: () => void;
  finalFocus?: RefObject<HTMLElement | null>;
  onSaved?: (message: string) => void;
} & ({ source: TemplateSource; slug: string; edit?: never } | {
  edit: TemplateDetail; source?: never; workspaceId?: string; changed: (item: TemplateDetail) => void;
});

export function TemplateEditor(props: EditorProps) {
  const { t } = useUi(), api = useTemplates(), { confirm } = useConfirm();
  const { source, edit, close, finalFocus } = props, item = source ?? edit;
  const [scope, setScope] = useState<"personal" | "workspace">("personal");
  const [confirmed, setConfirmed] = useState(false);
  const [title, setTitle] = useState(item.title.slice(0, 120)), [description, setDescription] = useState(item.description.slice(0, 500));
  const [instructions, setInstructions] = useState(item.instructions.slice(0, 2000));
  const { busy, run, problem } = useTemplateWrite(browserRandomId);
  const form = useId(), ready = !busy && Boolean(title.trim()) && (!source || confirmed);
  async function cancel() {
    if (busy) return;
    const dirty = title !== item.title.slice(0, 120) || description !== item.description.slice(0, 500) || instructions !== item.instructions.slice(0, 2000);
    if (!dirty || await confirm({ title: t("Discard changes?"), description: t("Your edits to this template will be lost."),
      confirmLabel: t("Discard"), cancelLabel: t("Keep editing"), danger: true })) close();
  }
  function submit() {
    if (!ready) return;
    const changes = { title: title.trim(), description: description.trim(), instructions: instructions.trim() };
    if (props.edit) {
      void run(changes, (_, signal) => api.update(props.edit.id, changes, { workspaceId: props.workspaceId, signal }), props.changed);
    } else {
      const body = { ...changes, slug: props.slug, versionId: props.source.versionId, scope, confirmFiles: true as const };
      void run(body, (requestId, signal) => api.save({ ...body, requestId }, { workspaceId: props.source.workspaceId, signal }), () => {
        props.onSaved?.(t(scope === "workspace" ? "Workspace template saved" : "Personal template saved"));
        close();
      });
    }
  }
  return <Dialog open size="wide" title={t(source ? "Save as template" : "Edit template")} disablePointerDismissal finalFocus={finalFocus}
    closeDisabled={busy} onOpenChange={open => { if (!open) void cancel(); }}
    footer={<>
      {problem && <div className="w-full"><Banner tone="danger" announce="assertive">{t(problem)}</Banner></div>}
      <Button onClick={() => void cancel()} disabled={busy}>{t("Cancel")}</Button>
      <Button type="submit" variant="primary" form={form} disabled={!ready} busy={busy}>{t(source ? "Save template" : "Save changes")}</Button>
    </>}>
    <form className="grid min-w-0 gap-4 wrap-anywhere" id={form} onSubmit={event => { event.preventDefault(); submit(); }}>
      <Field label={t("Template name")}><Input name="title" required maxLength={120} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} /></Field>
      <Field label={t("Description")}><Textarea className="min-h-16 sm:min-h-16" rows={2} maxLength={500} value={description} disabled={busy}
        placeholder={t("What job does this template help with?")} onChange={event => setDescription(event.target.value)} /></Field>
      <Field label={t("Customization instructions")}><Textarea className="min-h-16 sm:min-h-16" rows={2} maxLength={2000} value={instructions} disabled={busy}
        placeholder={t("Tell people and agents what to replace.")} onChange={event => setInstructions(event.target.value)} /></Field>
      {source && <>
        <div className="grid gap-2">
          <span className="font-medium">{t("Latest version of {title}", { title: source.title })}</span>
          <Inventory item={source} />
          <span className="text-sm text-(--color-text-secondary)">{t(copyNotice)}</span>
        </div>
        {source.canPublishWorkspace && <Segmented aria-label={t("Template audience")} value={scope} disabled={busy}
          options={[{ label: t("Personal"), value: "personal" }, { label: t("Workspace"), value: "workspace" }]}
          onValueChange={value => { setScope(value === "workspace" ? value : "personal"); setConfirmed(false); }} />}
        {scope === "workspace" ? <Banner tone="warning" title={t("New artifact for {name}", { name: source.workspaceName })}>{t(sharingWarning)}</Banner>
          : <Banner title={t("Personal")}>{t(privateNotice)}</Banner>}
        <label className="flex scroll-mb-4 cursor-pointer items-center gap-2"
          onFocus={event => { if (event.target.matches(":focus-visible")) event.currentTarget.scrollIntoView({ block: "nearest" }); }}>
          <Checkbox checked={confirmed} disabled={busy} onChange={event => {
            setConfirmed(event.target.checked);
            event.target.closest("label")?.scrollIntoView({ block: "nearest" });
          }} />
          {scope === "workspace" ? t("I’ve reviewed the files and agree to share them with {name}.", { name: source.workspaceName })
            : t("I’ve reviewed the files and embedded data.")}
        </label>
      </>}
    </form>
  </Dialog>;
}

export function SaveTemplate({ slug, close, finalFocus, onSaved }: Pick<EditorProps, "close" | "finalFocus" | "onSaved"> & { slug: string }) {
  const { t } = useUi(), api = useTemplates();
  const { value, problem, refresh } = useTemplateRead(useCallback((signal: AbortSignal) => api.source(slug, { signal }), [api, slug]));
  return value ? <TemplateEditor onSaved={onSaved} source={value} slug={slug} close={close} finalFocus={finalFocus} /> :
    <Dialog open title={t("Save as template")} finalFocus={finalFocus} onOpenChange={open => { if (!open) close(); }}>
      {problem ? <Banner again={refresh}>{t(problem)}</Banner> : <span role="status">{t("Checking files…")}</span>}
    </Dialog>;
}
