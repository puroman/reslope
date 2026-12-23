import { useEffect, useRef, useState } from "react";
import { useUi } from "../runtime";
import { usePhone } from "../use-phone";
import ArtifactCover from "./cover";
import type { CardSite } from "./model";
import { previewQueue } from "./preview-queue";

type Preview = { site: CardSite; src: string };
type State = "cover" | "loading" | "ready";

export default function ProgressivePreview({ site, src }: Preview) {
  const version = site.takenDownAt ? undefined : site.thumbnailVersion;
  return <Card key={version} site={site} src={src} />;
}

function Card({ site, src }: Preview) {
  const { path } = useUi();
  const phone = usePhone();
  const [missing, setMissing] = useState(false);
  const image = !site.takenDownAt && !missing && site.thumbnailVersion;
  if (!image && !site.takenDownAt && !phone) {
    const url = new URL(src, "https://preview.invalid");
    url.searchParams.set("__artifact_thumb", "1");
    const frame = url.pathname + url.search + url.hash;
    return <LivePreview key={frame} site={site} src={frame} />;
  }
  return <div className="progressive-preview" data-preview-state={image ? "image" : "cover"}>
    <ArtifactCover site={site} />
    {image && <img className="progressive-preview-image" alt="" draggable={false} loading="lazy" decoding="async"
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
        settle.current = finish;
        timer = window.setTimeout(() => finish("cover"), 10_000);
        show("loading");
      });
    }
    // Only an interrupted load may start again. A failure or timeout leaves the cover in place.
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

  return <div className="progressive-preview" ref={host} data-preview-state={state}>
    <ArtifactCover site={site} />
    {state !== "cover" && <iframe src={path(src)} title={t("{title} preview", { title: site.title })}
      sandbox="" inert tabIndex={-1} aria-hidden="true" scrolling="no"
      onLoad={() => settle.current?.("ready")} onError={() => settle.current?.("cover")} />}
  </div>;
}
