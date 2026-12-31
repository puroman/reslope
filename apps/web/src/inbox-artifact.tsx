import { useCallback, useEffect, useRef } from "react";
import { ExternalLink } from "lucide-react";
import { ARTIFACT_CANVAS_FIELD } from "@reslope/contracts/preview-canvas";
import { previewTarget } from "@reslope/ui/comments/anchored-workspace";
import { Banner, ButtonLink, Tooltip } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { useTheme } from "@reslope/ui/theme";
import { RouterLink } from "./router-link";
import { usePreviewArrival } from "./use-preview-arrival";

/** The artifact beside the message that is about it, in the version that was meant. It is here to look at: comments, versions and shared data are on its own page. */
export function InboxArtifact({ slug, versionId, title, href }: { slug: string; versionId: string; title: string; href: string }) {
  const { t, path } = useUi(), { resolved } = useTheme(), frame = useRef<HTMLIFrameElement>(null);
  const src = path(previewTarget(slug, versionId, "")), arrival = usePreviewArrival(frame, src, src);
  const sendTheme = useCallback(() => frame.current?.contentWindow?.postMessage({ [ARTIFACT_CANVAS_FIELD]: resolved }, "*"), [resolved]);
  useEffect(sendTheme, [sendTheme]);
  return <section data-artifact-beside={slug} aria-label={title} className="flex min-w-0 flex-1 flex-col border-s border-border motion-safe:animate-fade-in">
    <header className="flex flex-none items-center gap-2 border-b border-border py-1.5 ps-4 pe-2">
      <h2 className="m-0 min-w-0 flex-1 truncate text-base/6 font-medium sm:text-sm/5">{title}</h2>
      <Tooltip label={t("Open its page")}><ButtonLink component={RouterLink} href={href} variant="ghost" size="sm" iconOnly aria-label={t("Open its page")}><ExternalLink aria-hidden="true" /></ButtonLink></Tooltip>
    </header>
    {arrival === "missing" || arrival === "failed" ? <div className="p-4"><Banner announce="assertive">{t("Could not load the artifact.")}</Banner></div>
      : <iframe ref={frame} src={src} title={t("Preview of {artifact}", { artifact: title })} onLoad={sendTheme} referrerPolicy="no-referrer" sandbox="allow-forms allow-modals allow-scripts allow-popups" className="min-h-0 w-full flex-1 border-0 bg-background" />}
  </section>;
}
