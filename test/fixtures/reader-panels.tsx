import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "@reslope/ui/reader/reader.css";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { ConfirmProvider } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { TitleEditor } from "@reslope/ui/reader/details-editor";
import OfficialVersion from "@reslope/ui/reader/official-version";
import SiteDownload from "@reslope/ui/reader/site-download";
import { DataCopySettings, ForkDataDialog } from "@reslope/ui/reader/fork-data-dialog";
import VersionHistory from "@reslope/ui/reader/version-history";
import { FixtureLocale } from "./ui-locale";

const slug = "report", editable = { canRollback: true, canEditContent: true } as never, note = (message: string) => { document.body.dataset.note = message; };

function Panels() {
  const { request, Link } = useUi();
  const panels: Record<string, ReactNode> = {
    "/history": <VersionHistory slug={slug} permissions={editable} onUpload={() => note("upload")} onRolledBack={() => note("rolled back")} />,
    "/official": <OfficialVersion slug={slug} Link={Link} />,
    "/download": <SiteDownload slug={slug} request={request} />,
    "/copy": <ForkDataDialog slug={slug} versionId="id7" title="Report" request={request} onCreated={copy => note(copy.slug)} onClose={() => note("closed")} />,
    "/copy-settings": <DataCopySettings slug={slug} title="Report" allowed request={request} onSaved={() => note("saved")} onClose={() => note("closed")} />,
    "/title": <TitleEditor slug={slug} title="Quarterly report" canEdit onSaved={note} onError={note} />,
  };
  return <main id="main" style={{ padding: 24 }}>{panels[location.pathname]}</main>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><ConfirmProvider><Panels /></ConfirmProvider></FixtureLocale>);
