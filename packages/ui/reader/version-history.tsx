import { useState } from "react";
import { Eye, History, Loader2, RotateCcw } from "lucide-react";
import type { ReaderPermissions, ReaderVersion } from "@reslope/contracts/browser";
import { countText } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import { Banner, Button, ButtonLink, Chip, useConfirm } from "../design";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
import ReaderDrawer, { drawerNote } from "./drawer";
import { call, changeOfficial, OFFICIAL_CHANGED, useSiteData } from "./site-data";
import SiteDownload from "./site-download";

const SOURCE_LABEL: Record<ReaderVersion["source"], string> = { upload: "Uploaded", edit: "Edited", fork: "Forked", rollback: "Rolled back", build: "Built" };
type History = { versions: ReaderVersion[]; officialRevision?: number; canManageOfficial?: boolean };
type Props = {
  slug: string;
  collection?: string;
  permissions?: ReaderPermissions | null;
  onUpload?: () => void;
  onBeforeRollback?: () => boolean;
  onRolledBack?: () => void;
};

export default function VersionHistory(props: Props) {
  const { t } = useUi();
  return <ReaderDrawer icon={<History size={14} aria-hidden="true" />} label={t("Version history")}>
    {close => <Versions {...props} close={close} />}
  </ReaderDrawer>;
}

function Versions({ slug, collection, permissions, onUpload, onBeforeRollback, onRolledBack, close }: Props & { close: () => void }) {
  const { t, locale, path, request } = useUi();
  const { confirm } = useConfirm();
  const { data, error } = useSiteData<History>(request, `/api/v1/artifacts/${slug}/versions`, t("Failed to load"), { live: history => Boolean(history.canManageOfficial) });
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState("");

  async function run(version: ReaderVersion, work: () => Promise<unknown>) {
    setBusy(version.id);
    setProblem("");
    try { await work(); } catch (failure) { setProblem((failure as Error).message); }
    setBusy(undefined);
  }
  const designate = (version: ReaderVersion) => run(version, () => changeOfficial(request, slug, version.official ? undefined : version.id, data?.officialRevision,
    { failure: t("Could not change the official version"), conflict: t("The official version changed. Choose again.") }));
  async function rollback(version: ReaderVersion) {
    if (!await confirm({ title: t("Roll back to this version? A new version is added at the top of the history; neither the history nor the current content is lost.") })) return;
    if (onBeforeRollback && !onBeforeRollback()) return;
    await run(version, async () => {
      await call(request, `/api/v1/artifacts/${slug}/rollback`, t("Failed to roll back"), { method: "POST", body: { versionId: version.id } });
      window.dispatchEvent(new Event(OFFICIAL_CHANGED));
      onRolledBack?.();
    });
  }

  const shown = problem || error?.message;
  return <>
    {onUpload && permissions?.canEditContent && <Button onClick={() => { close(); onUpload(); }}>{t("Upload new version")}</Button>}
    {!data && !error && <p className={drawerNote}><Loader2 size={14} className="spin" /> {t("Loading…")}</p>}
    {shown && <Banner tone="danger" announce="assertive">{shown}</Banner>}
    {data?.versions.map((version, index) => <div key={version.id} className={cn("ver-row flex flex-col gap-2 rounded-xl border border-input bg-background px-4 py-3", version.current && "is-current border-ring shadow-xs")}>
      <div className="flex items-center gap-2">
        <span className="ver-num text-[17px]/6 font-semibold tracking-(--tracking-tight) tabular-nums sm:text-base/6">v{version.number ?? data.versions.length - index}</span>
        <Chip>{t(SOURCE_LABEL[version.source] ?? version.source)}</Chip>
        {version.official && <Chip className="bg-(--color-accent-subtle) text-foreground">{t("Official version")}</Chip>}
        {version.current && <Chip tone="success" className="ms-auto">{t("Current")}</Chip>}
      </div>
      <div className="flex items-center gap-2 text-muted-foreground">
        <span>{relTime(version.createdAt, t, locale)}</span>
        <span aria-hidden="true">·</span>
        <span>{countText(t, version.fileCount, "{n} file", "{n} files")}</span>
      </div>
      <div className="ver-row-actions mt-0.5 flex flex-wrap gap-1.5">
        <SiteDownload request={request} slug={slug} versionId={version.id} menuItem={false} />
        {data.canManageOfficial && <Button size="sm" disabled={Boolean(busy)} onClick={() => void designate(version)}>
          {t(version.official ? "Remove official designation" : "Set as official version")}</Button>}
        <ButtonLink variant="ghost" size="sm" href={path(`/s/${slug}?${new URLSearchParams({ version: version.id, ...(collection && { collection }) })}`)} target="_blank" rel="noreferrer">
          <Eye size={14} /> {t("Preview this version")}
        </ButtonLink>
        {/* The title sits on the span: disabled buttons get no hover, and that is when the reason matters. */}
        <span title={version.current ? t("This is already the current version") : undefined}>
          <Button size="sm" disabled={!permissions?.canRollback || version.current || Boolean(busy)} onClick={() => void rollback(version)}>
            {busy === version.id ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />} {t("Roll back to this version")}
          </Button>
        </span>
      </div>
    </div>)}
    {data?.versions.length === 0 && <p className={drawerNote}>{t("No versions yet.")}</p>}
  </>;
}
