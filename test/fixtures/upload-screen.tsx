import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { FeedUpload, UploadButton } from "@reslope/ui/upload/feed-upload";
import { nextPlace, useUpload, type VersionPlace } from "@reslope/ui/upload/use-upload";
import { useUi } from "@reslope/ui/runtime";
import { FixtureLocale } from "./ui-locale";

const query = new URLSearchParams(location.search);
const published = (slug: string) => { document.body.dataset.published = slug; };

/** The reader's part: the button, and the place of the version that it shows. */
function Version({ slug }: { slug: string }) {
  const { request } = useUi();
  const [note, setNote] = useState("");
  const [place, setPlace] = useState<VersionPlace>();
  const { busy, browse, view } = useUpload({ request, published(slug, version) { published(slug); setNote(`Version ${version!.number} is ready`); } });
  useEffect(() => { void request(`/api/v1/artifacts/${slug}/versions`).then(answer => answer.ok ? answer.json() : { versions: [], currentVersionId: "one" }).then(list => setPlace(nextPlace(list))); }, [request, slug]);
  return <><button id="next" disabled={busy || !place} onClick={() => browse({ slug, title: "Quarterly report", kind: query.get("kind") ?? "folder", audience: "tenant", ...place! })}>Upload new version</button>
    <a id="away" href="/elsewhere">Elsewhere</a><p>{note}</p>{view}</>;
}

function Screen() {
  const { request } = useUi();
  const [view, setView] = useState("all");
  if (location.pathname === "/version") return <><button id="leave" onClick={() => setView("left")}>Leave</button>{view !== "left" && <Version slug={query.get("slug")!} />}</>;
  // The button is replaced with the view around it, as in the library. The upload is not.
  return <FeedUpload account={query.get("account")} guest={query.has("guest")} write={request} published={published} renderJob={id => <p className="package-upload-hint" data-job={id}>Waiting to process</p>}>
    <main id="main"><header key={view} data-view={view}><h1>Artifacts</h1><UploadButton /></header>
      <a id="away" href="/elsewhere">Elsewhere</a><button id="yours" onClick={() => setView("yours")}>Yours</button></main>
  </FeedUpload>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><Screen /></FixtureLocale>);
