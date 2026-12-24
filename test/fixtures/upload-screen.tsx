import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import SetupGuide from "@reslope/ui/guide/setup";
import { FeedUpload, UploadButton } from "@reslope/ui/upload/feed-upload";
import PublishFromPage from "@reslope/ui/upload/publish-from-page";
import VersionUpload from "@reslope/ui/upload/version-upload";
import { useUi } from "@reslope/ui/runtime";
import { FixtureLocale } from "./ui-locale";

const query = new URLSearchParams(location.search);
const published = (slug: string) => { document.body.dataset.published = slug; };

function Screen() {
  const { request } = useUi();
  const [view, setView] = useState("all");
  if (location.pathname === "/receive") return <div className="pfp"><PublishFromPage write={request} published={published} /></div>;
  if (location.pathname === "/setup") return <SetupGuide base={location.origin}>{null}</SetupGuide>;
  const version = query.has("slug") && <VersionUpload request={request} onClose={() => { document.body.dataset.closed = "true"; }} onPublished={() => published(query.get("slug")!)}
    target={{ slug: query.get("slug")!, title: "Quarterly report", kind: query.get("kind") ?? "folder", canOfficial: true }} />;
  if (location.pathname === "/version") return version;
  // The button is replaced with the view around it, as in the library. The upload is not.
  return <FeedUpload write={request} published={published} renderJob={id => <p className="package-upload-hint" data-job={id}>Waiting to process</p>}>
    <main id="main"><header key={view} data-view={view}><h1>Artifacts</h1><UploadButton bar /></header>
      <a id="away" href="/elsewhere">Elsewhere</a><button id="yours" onClick={() => setView("yours")}>Yours</button>{version}</main>
  </FeedUpload>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><Screen /></FixtureLocale>);
