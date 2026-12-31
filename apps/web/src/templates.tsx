import { useCallback, useState } from "react";
import { useLocation, useNavigate, useRouteLoaderData } from "react-router";
import { FileUp, LayoutTemplate, LockKeyhole, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { cleanName } from "@reslope/contracts/names";
import type { TemplateDetail, TemplateList, TemplateScope, TemplateSummary } from "@reslope/contracts/templates";
import { browserRandomId } from "@reslope/ui/browser-random-id";
import { cn } from "@reslope/ui/cn";
import { Banner, Button, Card, Dialog, EmptyState, Field, Input, MenuItem, MenuRadioGroup, MenuRadioItem, Select, Separator, useConfirm } from "@reslope/ui/design";
import { canvasClass, scrollClass } from "@reslope/ui/feed/classes";
import { Caption, FeedList } from "@reslope/ui/feed/feed-list";
import { Pager } from "@reslope/ui/feed/pager";
import ProgressivePreview from "@reslope/ui/feed/progressive-preview";
import { ResultsSkeleton } from "@reslope/ui/feed/results-skeleton";
import { useFeedView } from "@reslope/ui/feed/use-feed-view";
import { DisplayMenu, type FeedView } from "@reslope/ui/feed/view-switch";
import { relTime, shortTime } from "@reslope/ui/rel-time";
import { useUi } from "@reslope/ui/runtime";
import { TemplateCover } from "@reslope/ui/templates/cover";
import { copyNotice, removalNotice, retainedNotice, scopes, useTemplateRead, useTemplateWrite } from "@reslope/ui/templates/model";
import { useFeedUpload } from "@reslope/ui/upload/feed-upload";
import { AppHead, ResultCount } from "./app-shell";
import type { HomePage } from "./presentation";
import { RouterLink } from "./router-link";
import { Inventory, TemplateEditor, templatesClient, useTemplates } from "./template-editor";

const pageSize = 18;
const previewPolicy = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;

/** The address of the page. Only the browser knows it: the library loads under it. */
export const TEMPLATES_MARK = "#templates";
/** Whether this is the page of templates, or that of the one it names. */
export const isTemplates = (hash: string) => hash === TEMPLATES_MARK || named(hash) !== undefined;
const named = (hash: string) => hash.match(/^#templates\/([\w-]{1,200})$/)?.[1];

/** A server with the feature finds a template in any workspace of the person, so its address says enough. The workspace that somebody chose it in still counts, because a copy goes there. */
type Choice = { id: string; workspaceId?: string };

/** Saved templates have a picture of their version, and until there is one the drawing. */
function TemplatePicture({ item }: { item: TemplateSummary }) {
  const { sourceSlug: slug, thumbnailVersion, title, kind, versionCreatedAt: updatedAt = 0 } = item, drawing = <TemplateCover item={item} />;
  return slug && thumbnailVersion ? <ProgressivePreview site={{ slug, thumbnailVersion, title, kind, updatedAt }} src="" cover={drawing} /> : drawing;
}

/** A template is the card of an artifact that people copy. */
export function TemplateCard({ item, workspaceId, view }: { item: TemplateSummary; workspaceId: string; view: FeedView }) {
  const { t, locale } = useUi(), addressed = useRouteLoaderData<HomePage>("home")?.instance?.features?.includes("template-address");
  const { description, authorName, versionCreatedAt: at } = item;
  /** In a table, the date has a column and leaves room for more. */
  const about = [t(scopes[item.scope]), authorName, (!at || view === "table") && description].filter(Boolean).join(" · ");
  return <Card title={item.title} layout={view === "table" ? "list" : "grid"} cover={<TemplatePicture item={item} />}
    renderLink={link => <RouterLink {...link} href={"/" + TEMPLATES_MARK + (addressed ? "/" + item.id : "")} state={{ template: { id: item.id, workspaceId } }} aria-label={item.title} />}
    meta={<Caption view={view} icon={<LayoutTemplate className="size-3.5 flex-none" aria-hidden="true" />} who={<span title={description}>{about}</span>}
      when={at && relTime(at, t, locale)} short={at && shortTime(at, t, locale)} />} />;
}

const NONE: TemplateList = { templates: [], total: 0, workspaceId: "", workspaceName: "", canPublishWorkspace: false };
/** The templates that a search of the library finds. The server renders this page too, so the client is made only for a search. */
export function useFoundTemplates(q: string) {
  const { path } = useUi();
  const read = useCallback(async (signal: AbortSignal) => q ? templatesClient(path).list({ q, limit: 8, offset: 0 }, { signal }) : NONE, [path, q]);
  return useTemplateRead(read).value ?? NONE;
}

/** A page beside the sidebar, as the library is. The chosen template takes the place of the list, and Back in the browser returns to it. */
export function TemplateLibrary({ privateUpload, isAdmin }: { privateUpload: boolean; isAdmin: boolean }) {
  const { t } = useUi(), upload = useFeedUpload(), api = useTemplates(), navigate = useNavigate();
  const { state, hash } = useLocation(), opened: Choice | undefined = state?.template, id = named(hash);
  const chosen = id && opened?.id !== id ? { id } : opened;
  const [scope, setScope] = useState<TemplateScope>(), [page, setPage] = useState(0);
  const [workspaceId, setWorkspaceId] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [removed, setRemoved] = useState<{ grantRetained?: boolean }>();
  const { view, setView } = useFeedView("templates");
  const { value, problem, refresh } = useTemplateRead(useCallback((signal: AbortSignal) =>
    api.list({ scope, limit: pageSize, offset: page * pageSize }, { signal, workspaceId }), [api, scope, page, workspaceId]));
  const write = useTemplateWrite(browserRandomId), { confirm } = useConfirm();
  async function changeBuiltins(enabled: boolean) {
    if (!await confirm({
      title: enabled ? t("Show built-in templates in every workspace?") : t("Hide built-in templates in every workspace?"),
      description: t("This changes the template library for everyone on this server. Saved templates and existing copies stay available."),
      confirmLabel: enabled ? t("Show templates") : t("Hide templates"),
    })) return;
    await write.run(enabled, (_, signal) => api.setBuiltinTemplates(enabled, { signal }), () => {
      setPage(0);
      setScope(undefined);
      refresh();
    });
  }
  if (chosen) return <TemplateDetails key={chosen.id} {...chosen} refresh={refresh}
    onRemoved={result => { setRemoved(result); void navigate("/" + TEMPLATES_MARK, { replace: true }); }} />;
  return <>
    <AppHead title={t("Templates")} count={<ResultCount data-result-count={value?.total}>{value?.total || null}</ResultCount>}
      actions={<>
        {value?.workspaces && value.workspaces.length > 1 && <Select variant="ghost" aria-label={t("Choose workspace")}
          className="max-w-48" value={value.workspaceId} onChange={event => { setWorkspaceId(event.target.value); setPage(0); }}>
          {value.workspaces.map(each => <option key={each.workspaceId} value={each.workspaceId}>{cleanName(each.workspaceName) || each.workspaceId}</option>)}
        </Select>}
        <DisplayMenu view={view} setView={setView}>
          <MenuRadioGroup value={scope ?? "all"} onValueChange={next => { setPage(0); setScope(next === "all" ? undefined : next as TemplateScope); }}>
            <MenuRadioItem closeOnClick value="all" label={t("All templates")} />
            {Object.entries(scopes).filter(([key]) => key !== "builtin" || scope === "builtin" || value?.builtinTemplates !== false).map(([value, label]) => <MenuRadioItem closeOnClick key={value} value={value} label={t(label)} />)}
          </MenuRadioGroup>
          {isAdmin && typeof value?.builtinTemplates === "boolean" && <>
            <Separator />
            <MenuItem disabled={write.busy} label={value.builtinTemplates ? t("Hide built-in templates") : t("Show built-in templates")} onClick={() => void changeBuiltins(!value.builtinTemplates)} />
          </>}
        </DisplayMenu>
        <Button size="sm" onClick={() => setAdding(true)} aria-label={t("Add template")}><Plus aria-hidden="true" /><span className="max-sm:hidden">{t("Add template")}</span></Button>
      </>} />
    <div key={JSON.stringify([scope, page])} className={canvasClass} tabIndex={-1}>
      {(removed || problem || write.problem) && <div className="grid gap-3 px-6 pt-6 max-sm:px-4 max-sm:pt-4">
        {write.problem && <Banner>{t(write.problem)}</Banner>}
        {removed && <Banner title={t("Template removed")} tone={removed.grantRetained ? "warning" : "success"} announce="polite"
          actions={<Button size="sm" variant="ghost" onClick={() => setRemoved(undefined)}>{t("Dismiss")}</Button>}>
          {removed.grantRetained && t(retainedNotice)}
        </Banner>}
        {problem && <Banner again={() => { setWorkspaceId(undefined); refresh(); }}>{t(problem)}</Banner>}
      </div>}
      {problem ? null : !value ? <ResultsSkeleton count={8} view={view} />
        : !value.templates.length ? <EmptyState icon={<Search />} title={t("No templates found")} actions={scope || page ? <Button onClick={() => { setPage(0); setScope(undefined); }}>{t("Show all templates")}</Button> : undefined}>
          {t("Use “Save as template” on an artifact you own to add one here.")}
        </EmptyState> : <>
          <FeedList view={view} second={t("About")} dated={value.templates.some(({ versionCreatedAt }) => versionCreatedAt)}>
            {value.templates.map(item => <TemplateCard key={item.id} item={item} workspaceId={value.workspaceId} view={view} />)}
          </FeedList>
          {value.total > pageSize && <Pager page={page} pages={Math.ceil(value.total / pageSize)} onPage={setPage} />}
        </>}
    </div>
    {adding && <Dialog open title={t("Add a template")} onOpenChange={open => { if (!open) setAdding(false); }}
      footer={privateUpload && <Button variant="primary" disabled={upload.busy} onClick={() => { upload.browse("template"); setAdding(false); }}><FileUp aria-hidden="true" />{t("Upload a file")}</Button>}>
      <p className="m-0">{t(privateUpload ? "Upload a page, document or archive as a private artifact. Review its files before choosing who can use the template." : "This server can’t guarantee a private upload. Use an existing artifact instead.")}</p>
      <p className="m-0">{t("Already have an artifact? Choose “Save as template” in its menu. For a large archive, wait for processing to finish first.")}</p>
    </Dialog>}
  </>;
}

function TemplateDetails({ id, workspaceId: asked, refresh, onRemoved }: Choice & { refresh: () => void; onRemoved: (result: { grantRetained?: boolean }) => void }) {
  const { t, locale } = useUi(), api = useTemplates(), { confirm } = useConfirm(), navigate = useNavigate();
  const [title, setTitle] = useState<string>(), [editing, setEditing] = useState(false), [updated, setUpdated] = useState<TemplateDetail>();
  const { value, problem, refresh: again } = useTemplateRead(useCallback((signal: AbortSignal) => api.get(id, { signal, workspaceId: asked }), [api, id, asked]));
  const write = useTemplateWrite(browserRandomId);
  const item = updated ?? value, workspaceId = asked ?? value?.workspaceId, pictured = Boolean(item?.thumbnailVersion);
  const name = (title ?? item?.title ?? "").trim();
  async function remove() {
    if (!item?.canManage || !await confirm({ title: t("Remove “{title}”?", { title: item.title }), description: t(removalNotice(item.scope)), confirmLabel: t("Remove"), danger: true })) return;
    await write.run("remove", (_, signal) => api.remove(id, { signal, workspaceId }), result => {
      refresh();
      onRemoved(result);
    });
  }
  function create() {
    if (!name || write.busy) return;
    void write.run({ title: name }, (requestId, signal) => api.use(id, { requestId, title: name }, { workspaceId, signal }), copy => {
      void navigate("/s/" + encodeURIComponent(copy.slug), { state: { templateCopy: true } });
    });
  }
  return <>
    <AppHead title={<><RouterLink href={"/" + TEMPLATES_MARK} className="font-normal text-(--color-text-secondary) no-underline hover:text-foreground">{t("Templates")}</RouterLink>
      <span aria-hidden="true" className="mx-2 font-normal text-muted-foreground">/</span><bdi>{item?.title ?? t("Template details")}</bdi></>} />
    <div className={cn(scrollClass, "px-6 pb-8 outline-none max-sm:px-4")} tabIndex={-1}>
      {problem ? <div className="pt-6"><Banner again={again}>{t(problem)}</Banner></div> : !item ? <span role="status" className="block pt-6 text-(--color-text-secondary)">{t("Loading template…")}</span>
        : <div className="grid min-w-0 gap-8 pt-6 wrap-anywhere lg:has-[iframe]:h-full lg:has-[iframe,[data-template-picture]]:grid-cols-[minmax(0,1fr)_20rem]">
          {item.scope === "builtin" && item.previewHtml && <iframe className="box-border h-80 w-full rounded-xl border border-border lg:h-full"
            title={t("Template preview")} referrerPolicy="no-referrer" sandbox="" srcDoc={previewPolicy + item.previewHtml} />}
          {pictured && <div data-template-picture className="aspect-[16/10] overflow-hidden rounded-xl border border-border"><TemplatePicture item={item} /></div>}
          <div className="grid min-w-0 max-w-xl content-start gap-5">
            {item.versionCreatedAt && <p className="m-0 text-sm text-(--color-text-secondary)">{[t(scopes[item.scope]), item.authorName, relTime(item.versionCreatedAt, t, locale)].filter(Boolean).join(" · ")}</p>}
            {item.description && <p className="m-0">{item.description}</p>}
            <form className="grid gap-3" onSubmit={event => { event.preventDefault(); create(); }}>
              <Field label={t("New artifact name")}><Input required maxLength={120} value={title ?? item.title} disabled={write.busy} onChange={event => setTitle(event.target.value)} /></Field>
              {write.problem && <Banner tone="danger" announce="assertive">{t(write.problem)}</Banner>}
              <Button variant="primary" type="submit" busy={write.busy} disabled={!name || write.busy}><LockKeyhole aria-hidden="true" />{t("Create private copy")}</Button>
              <span className="text-sm text-(--color-text-secondary)">{t(copyNotice)}</span>
            </form>
            {item.instructions && <div className="grid gap-1">
              <strong className="font-medium">{t("How to customize")}</strong><span className="whitespace-pre-wrap text-(--color-text-secondary)">{item.instructions}</span>
            </div>}
            <Inventory item={item} />
            {item.canManage && <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" disabled={write.busy} onClick={() => setEditing(true)}><Pencil aria-hidden="true" />{t("Edit template")}</Button>
              <Button variant="ghost" size="sm" disabled={write.busy} className="text-destructive" onClick={() => void remove()}><Trash2 aria-hidden="true" />{t("Remove template")}</Button>
            </div>}
          </div>
        </div>}
      {item && editing && <TemplateEditor edit={item} workspaceId={workspaceId} close={() => setEditing(false)}
        changed={saved => { setUpdated(saved); setEditing(false); refresh(); }} />}
    </div>
  </>;
}
