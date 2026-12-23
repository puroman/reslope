import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "@reslope/ui/reader/reader.css";
import { createRoot } from "react-dom/client";
import { useState, type ReactNode } from "react";
import { ConfirmProvider } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import AdminActivity from "@reslope/ui/reader/admin-activity";
import { DescriptionEditor, TitleEditor } from "@reslope/ui/reader/details-editor";
import OfficialVersion from "@reslope/ui/reader/official-version";
import SiteDownload from "@reslope/ui/reader/site-download";
import { DataCopySettings, ForkDataDialog } from "@reslope/ui/reader/fork-data-dialog";
import { TagEditor } from "@reslope/ui/reader/tag-editor";
import VersionHistory from "@reslope/ui/reader/version-history";
import { FixtureLocale } from "./ui-locale";

const slug = "report", editable = { canRollback: true, canEditContent: true } as never, note = (message: string) => { document.body.dataset.note = message; };

function Tags() {
  const [tags, setTags] = useState(["report"]);
  return <><TagEditor slug={slug} initialTags={tags} groups={[]} canEdit onError={note} /><button onClick={() => setTags(["report", "board"])}>Newer tags</button></>;
}

function Panels() {
  const { request, Link } = useUi();
  const panels: Record<string, ReactNode> = {
    "/history": <VersionHistory slug={slug} permissions={editable} onUpload={() => note("upload")} onRolledBack={() => note("rolled back")} />,
    "/official": <OfficialVersion slug={slug} Link={Link} />,
    "/download": <SiteDownload slug={slug} request={request} />,
    "/tags": <Tags />,
    "/copy": <ForkDataDialog slug={slug} versionId="id7" title="Report" request={request} onCreated={copy => note(copy.slug)} onClose={() => note("closed")} />,
    "/copy-settings": <DataCopySettings slug={slug} title="Report" allowed request={request} onSaved={() => note("saved")} onClose={() => note("closed")} />,
    "/activity": <AdminActivity slug={slug} />,
    "/title": <TitleEditor slug={slug} title="Quarterly report" canEdit onSaved={note} onError={note} />,
    "/description": <DescriptionEditor slug={slug} description="Numbers for the board" canEdit onSaved={note} onError={note} />,
  };
  return <main id="main" style={{ padding: 24 }}>{panels[location.pathname]}</main>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><ConfirmProvider><Panels /></ConfirmProvider></FixtureLocale>);
