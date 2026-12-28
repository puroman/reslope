import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "@reslope/ui/reader/reader.css";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { ConfirmProvider } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import RenameDialog from "@reslope/ui/reader/rename-dialog";
import SiteDeleteDialog from "@reslope/ui/reader/site-delete-action";
import ConfirmDialog from "@reslope/ui/confirm-dialog";
import SiteDownload from "@reslope/ui/reader/site-download";
import VersionHistory, { useVersions } from "@reslope/ui/reader/version-history";
import { FixtureLocale } from "./ui-locale";

const slug = "report", note = (message: string) => { document.body.dataset.note = message; };

function Versions({ selected }: { selected: string }) {
  const { Link } = useUi();
  return <VersionHistory slug={slug} list={useVersions(slug, selected, true)} selected={selected} href={({ id }) => `/history?version=${id}`} Link={Link}
    onUpload={() => note("upload")} mayRestore={() => true} onRestored={from => note(`${from} is restored`)} />;
}

function Panels() {
  const { request } = useUi();
  const panels: Record<string, ReactNode> = {
    "/history": <Versions selected={new URLSearchParams(location.search).get("version") ?? "id7"} />,
    "/download": <SiteDownload slug={slug} kind="folder" request={request} />,
    "/title": <RenameDialog slug={slug} title="Quarterly report" onSaved={() => note("renamed")} onClose={() => note(`${document.body.dataset.note ?? ""} closed`)} />,
    "/question": <ConfirmDialog fromArtifact={!location.search} title="Open example.org?" body="This link leaves the preview." confirmLabel="Open link"
      onConfirm={async () => note("opened")} onClose={() => note(document.body.dataset.note ?? "cancelled")} />,
    "/delete": <SiteDeleteDialog slug={slug} title="Quarterly report" onDeleted={() => note("deleted")} onClose={() => note(`${document.body.dataset.note ?? ""} closed`)} />,
  };
  return <main id="main" style={{ padding: 24 }}>{panels[location.pathname]}</main>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><ConfirmProvider><Panels /></ConfirmProvider></FixtureLocale>);
