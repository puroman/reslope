import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { createRoot } from "react-dom/client";
import { FeedUpload } from "@reslope/ui/upload/feed-upload";
import PublishFromPage from "@reslope/ui/upload/publish-from-page";
import VersionUpload from "@reslope/ui/upload/version-upload";
import { useUi } from "@reslope/ui/runtime";
import { FixtureLocale } from "./ui-locale";

const query = new URLSearchParams(location.search);
const published = (slug: string) => { document.body.dataset.published = slug; };

function Screen() {
  const { request } = useUi();
  if (location.pathname === "/receive") return <div className="pfp"><PublishFromPage write={request} published={published} /></div>;
  const version = query.has("slug") && <VersionUpload request={request} onClose={() => { document.body.dataset.closed = "true"; }} onPublished={() => published(query.get("slug")!)}
    target={{ slug: query.get("slug")!, title: "Quarterly report", kind: query.get("kind") ?? "folder", canOfficial: true }} />;
  if (location.pathname === "/version") return version;
  return <main id="main"><h1>Artifacts</h1><a id="away" href="/elsewhere">Elsewhere</a>
    <FeedUpload write={request} published={published} renderJob={id => <p className="package-upload-hint" data-job={id}>Waiting to process</p>} />{version}</main>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><Screen /></FixtureLocale>);
