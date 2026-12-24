import { useEffect, useState } from "react";
import { Link2, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "../cn";
import { Banner, Button, Field, FocusCard, Input } from "../design";
import { smallText } from "../design/overlay";
import { HtmlFrame } from "../editor/html-frame";
import { useUi } from "../runtime";
import { browserUploads } from "./browser-uploads";
import { isFromOpener, missingLocalAssets, parseIncomingPage, type IncomingPage } from "./incoming-page";
import { problemFrom } from "./problem-notice";
import type { PublishActions } from "./publish-actions";

/** Where the bookmarklet sends a page. The person checks it here and confirms. */
export default function PublishFromPage(actions: PublishActions) {
  const { t, Link } = useUi();
  const [page, setPage] = useState<IncomingPage | null>(null);
  useEffect(() => {
    const listening = new AbortController();
    window.addEventListener("message", ({ source, data }) => {
      const incoming = isFromOpener(source, window.opener) ? parseIncomingPage(data) : null;
      if (!incoming) return;
      listening.abort();
      setPage(incoming);
    }, { signal: listening.signal });
    window.opener?.postMessage({ __reslopeReady: 1 }, "*");
    return () => listening.abort();
  }, []);
  if (page) return <ConfirmPage page={page} {...actions} />;
  return <FocusCard size="wide" title={t("Waiting for page content…")} description={<>
    {t("This address is opened by the bookmarklet, which brings the current page's content along. If you came here directly, go back to the")}{" "}
    <Link href="/for-agents">{t("Setup page")}</Link>{" "}{t("and drag its \"Publish this page\" button to your bookmarks bar.")}
  </>} />;
}

function ConfirmPage({ page, write, published }: PublishActions & { page: IncomingPage }) {
  const { t, path } = useUi();
  const [uploads] = useState(() => browserUploads(write, t, path("/")));
  const [missing] = useState(() => missingLocalAssets(page.html));
  const [title, setTitle] = useState(page.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function publish() {
    setBusy(true);
    setError("");
    try {
      const result = await uploads.publish({ content: page.html, title: title.trim() });
      if (result && "slug" in result) published(result.slug);
    } catch (problem) {
      setError(problemFrom(problem, t("Publish failed")).message);
      setBusy(false);
    }
  }
  return <FocusCard size="wide" title={t("Confirm publishing")}>
    {page.url && <p className={cn("pfp-source m-0 text-(--color-text-secondary)", smallText)}>{t("From")} <code>{page.url}</code></p>}
    <Field className="pfp-field w-full text-start" label={t("Title")}>
      <Input value={title} placeholder={t("Site title (optional)")} onChange={event => setTitle(event.target.value)} />
    </Field>
    {missing.length > 0 && <MissingFiles paths={missing} />}
    {/* SECURITY: scripts run without allow-same-origin, so the page cannot reach the platform. */}
    <div className="aspect-video w-full overflow-clip rounded-xl border border-border"><HtmlFrame className="size-full border-0" title={t("Preview")} sandbox="allow-scripts" html={page.html} /></div>
    <div className={cn("upload-error-slot min-h-5 text-destructive", smallText)} role="status">{error}</div>
    <div className="pfp-actions flex flex-wrap justify-center gap-2">
      <Button data-ui-action="upload" variant="primary" disabled={busy} onClick={() => void publish()}>
        {busy ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />} {t("Publish and get a link")}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={() => window.close()}>{t("Cancel")}</Button>
    </div>
  </FocusCard>;
}

function MissingFiles({ paths }: { paths: string[] }) {
  const { t, Link } = useUi(), shown = paths.slice(0, 5), more = paths.length - shown.length;
  return <Banner tone="warning" announce="polite" icon={<TriangleAlert size={16} />}
    title={t("This page references {n} local files that will be missing after publishing.", { n: paths.length })}>
    <>
      <p className="m-0">
        {t("The bookmarklet only carries the current document. To bring them along, drop the whole folder into the")}{" "}
        <Link href="/">{t("upload area on the home page")}</Link>.
      </p>
      <ul className="mt-2 mb-0 ps-5">{shown.map(path => <li key={path}><code>{path}</code></li>)}</ul>
      {more > 0 && <p className="m-0 mt-1">{t("…and {n} more", { n: more })}</p>}
    </>
  </Banner>;
}
