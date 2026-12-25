import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { LucideProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import DefaultSharingSettings from "@reslope/ui/sharing/default-settings";
import MoveSharingDialog from "@reslope/ui/sharing/move-dialog";
import NewArtifactAccess, { useNewArtifactAccess } from "@reslope/ui/sharing/new-artifact-access";
import ScopeSharingDialog from "@reslope/ui/sharing/scope-dialog";
import type { SharingPreview } from "@reslope/contracts/sharing-policy";

const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
const slugs = ["pricing", "report"], folders = [{ id: "f1", name: "Launch" }, { id: "f2", name: "Research" }];
const known: SharingPreview = { confirmation: "preview-1", excluded: 0, unchanged: 0, items: [{ slug: "pricing", title: "Pricing and plans", tenantName: "Sample Workspace",
  before: { audience: "private", comments: true }, after: { audience: "anyone", comments: true }, source: "folder", sourceName: "Launch", changed: true }] };

function Personal() {
  return <NewArtifactAccess access={useNewArtifactAccess("sam")} />;
}

function Screen() {
  const [open, setOpen] = useState(true), [saved, setSaved] = useState(0);
  const actions = { onClose: () => setOpen(false), onSaved: () => setSaved(count => count + 1) };
  const screen = {
    folder: <ScopeSharingDialog folderId="f1" {...actions} />,
    all: <ScopeSharingDialog folderId={null} {...actions} />,
    delete: <ScopeSharingDialog folderId="f1" deleting {...actions} />,
    move: <MoveSharingDialog slugs={slugs} folders={folders} initialFolderId={null} {...actions} />,
    dropped: <MoveSharingDialog slugs={slugs.slice(1)} folders={folders} initialFolderId="f1" initialPreview={known} {...actions} />,
    personal: <Personal />,
    organization: <DefaultSharingSettings tenantId="t1" />,
  }[location.search.slice(1)];
  return <><output>{open ? "open" : "closed"}, saved {saved}</output>{open && screen}</>;
}

createRoot(document.getElementById("root")!).render(<StrictMode>
  <UiProvider t={words} path={path => path}><LucideProvider><Screen /></LucideProvider></UiProvider>
</StrictMode>);
