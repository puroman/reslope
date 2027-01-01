import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { useHandheld } from "../use-phone";
import ArtifactCover from "./cover";
import type { CardSite } from "./model";
import { previewQueue } from "./preview-queue";

/** Without `src` there is no live preview: a missing picture leaves the cover, which is that of an artifact unless the page has its own. */
type Preview = { site: CardSite; src: string; cover?: ReactNode };
/* The transparent sheet over the frame keeps the pointer and the wheel on the page, never in the thumbnail. */
const previewClass = "progressive-preview group/preview relative size-full after:absolute after:inset-0 after:z-(--layer-raised)";
/* Every thumbnail lays the page out 1280px wide and scales it to fill the box edge to edge.
   The width is important because base.css caps every iframe at its box. */
const frameClass = cn(
  "pointer-events-none absolute start-0 top-0 h-[calc(100%/var(--thumb-scale,.5))] w-thumbnail max-w-none! origin-top-left scale-(--thumb-scale,.5) border-0 bg-(--color-preview-light)",
  "opacity-0 transition-opacity duration-(--duration-base) ease-out group-data-[preview-state=ready]/preview:opacity-100",
);

/* A picture can be transparent, and then the drawn cover must not show through. The ground ends a pixel before the edge, where it would shine around a dark picture. */
const groundClass = "bg-[linear-gradient(var(--color-preview-light),var(--color-preview-light))] bg-size-[calc(100%-2px)_calc(100%-2px)] bg-center bg-no-repeat";

type State = "cover" | "loading" | "ready";

export default function ProgressivePreview({ site, src, cover }: Preview) {
  const version = site.takenDownAt ? undefined : site.thumbnailVersion;
  return <Card key={version} site={site} src={src} cover={cover} />;
}

function Card({ site, src, cover = <ArtifactCover site={site} /> }: Preview) {
  const { path } = useUi();
  const phone = useHandheld();
  const [missing, setMissing] = useState(false);
  const image = !site.takenDownAt && !missing && site.thumbnailVersion;
  if (!image && src && !site.takenDownAt && !phone) {
    const url = new URL(src, "https://preview.invalid");
    url.searchParams.set("__artifact_thumb", "1");
    const frame = url.pathname + url.search + url.hash;
    return <LivePreview key={frame} site={site} src={frame} />;
  }
  return <div className={previewClass} data-preview-state={image ? "image" : "cover"}>
    {cover}
    {image && <img className={cn(groundClass, "pointer-events-none absolute inset-0 size-full max-w-none object-cover object-top select-none")} alt="" draggable={false} loading="lazy" decoding="async"
      src={path(`/api/thumbnails/${encodeURIComponent(site.slug)}?v=${encodeURIComponent(image)}`)} onError={() => setMissing(true)} />}
  </div>;
}

function leavesPage(event: MouseEvent) {
  if (event.button || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.getAttribute("target") === "_blank" || link.hasAttribute("download")) return false;
  const next = new URL(link.href, location.href);
  return next.origin === location.origin && (next.pathname !== location.pathname || next.search !== location.search);
}

/** A frame also counts as loaded when the browser shows its own empty error page in it. Only the status tells, where the browser knows it. */
function answered(frame: HTMLIFrameElement) {
  const entry = performance.getEntriesByName(frame.src).at(-1) as PerformanceResourceTiming | undefined;
  const status = entry?.responseStatus;
  return status === undefined || (status > 0 && status < 400);
}

function LivePreview({ site, src }: Preview) {
  const { t, path } = useUi();
  const host = useRef<HTMLDivElement>(null);
  const [state, show] = useState<State>("cover");
  const settle = useRef<((result: State) => void) | null>(null);

  useEffect(() => {
    if (!window.ResizeObserver) return;
    const card = host.current!;
    const fit = () => card.style.setProperty("--thumb-scale", String(card.clientWidth / 1280));
    const observer = new ResizeObserver(fit);
    fit();
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!window.IntersectionObserver) return;
    const listeners = new AbortController();
    const { signal } = listeners;
    let visible = false;
    let timer: number, cancel: (() => void) | undefined, release: (() => void) | undefined;
    function stop() {
      window.clearTimeout(timer);
      cancel?.();
      release?.();
      cancel = release = undefined;
      settle.current = null;
    }
    function dispose() {
      listeners.abort();
      view.disconnect();
      stop();
    }
    function finish(result: State) {
      dispose();
      show(result);
    }
    function start() {
      cancel = previewQueue.enqueue(done => {
        if (!visible || document.hidden || signal.aborted) return done();
        release = done;
        settle.current = result => {
          if (result === "ready") return finish(result);
          stop();
          show(result);
        };
        timer = window.setTimeout(() => finish("cover"), 10_000);
        show("loading");
      });
    }
    // An interrupted or refused load may start again, once the card or the window is looked at anew. A timeout leaves the cover in place.
    function refresh() {
      if (signal.aborted) return;
      stop();
      show("cover");
      if (visible && !document.hidden) timer = window.setTimeout(start, 250);
    }
    const view = new IntersectionObserver(entries => {
      const inView = entries.at(-1)?.isIntersecting ?? false;
      if (visible === inView) return;
      visible = inView;
      refresh();
    });
    view.observe(host.current!);
    document.addEventListener("visibilitychange", refresh, { signal });
    document.addEventListener("click", event => {
      if (leavesPage(event)) finish("cover");
    }, { capture: true, signal });
    return dispose;
  }, []);

  return <div className={previewClass} ref={host} data-preview-state={state}>
    <ArtifactCover site={site} />
    {state !== "cover" && <iframe src={path(src)} title={t("{title} preview", { title: site.title })}
      sandbox="" inert tabIndex={-1} aria-hidden="true" scrolling="no" className={frameClass}
      onLoad={event => settle.current?.(answered(event.currentTarget) ? "ready" : "cover")} onError={() => settle.current?.("cover")} />}
  </div>;
}
