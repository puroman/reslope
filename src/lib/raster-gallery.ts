import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { rasterMediaType, rasterTypes } from "@reslope/contracts/raster-image";

export function prepareRasterGallery(html: string, base: string, root: string, onMedia?: () => void): string {
  if (!/<(?:img|script|video)[\s/>]/i.test(html)) return html;
  const origin = "https://preview.invalid";
  const edits: { start: number; end: number; value: string }[] = [];
  let scripted = false;
  function local(value: string | undefined) {
    if (!value) return;
    const url = URL.parse(value, origin + base);
    if (url?.origin === origin && url.pathname.startsWith(root) && !url.search && !url.hash) return url.pathname;
  }
  const pending: DefaultTreeAdapterTypes.Node[] = [parse(html, { sourceCodeLocationInfo: true })];
  while (pending.length) {
    const node = pending.pop()!;
    if ("childNodes" in node) for (const child of node.childNodes) pending.push(child);
    if (!("tagName" in node)) continue;
    const attr = (name: string) => node.attrs.find(a => a.name === name)?.value;
    if (node.tagName === "meta" && attr("http-equiv")?.toLowerCase() === "content-security-policy") return html;
    if (node.tagName === "script" && attr("data-artifact-bootstrap") === undefined) scripted = true;
    const tag = node.sourceCodeLocation?.startTag, attrs = node.sourceCodeLocation?.attrs;
    if (!tag) continue;
    if (node.tagName === "video") {
      const sources = [attr("src"), ...node.childNodes.flatMap(n => "tagName" in n && n.tagName === "source" ? n.attrs.filter(a => a.name === "src").map(a => a.value) : [])].filter(Boolean);
      if (attr("autoplay") !== undefined || !sources.length || !sources.every(src => local(src))) continue;
      const preload = attr("preload");
      if (preload !== "none" && attr("data-artifact-preload") === undefined) {
        const value = preload === undefined ? "default" : preload.toLowerCase() === "auto" || preload === "" ? "auto" : "metadata";
        const location = attrs?.preload;
        const at = location?.startOffset ?? tag.startOffset + 6;
        edits.push({ start: at, end: location?.endOffset ?? at, value: (location ? "" : " ") + 'preload="none" data-artifact-preload="' + value + '"' });
      }
      if (attrs?.poster && attr("data-artifact-poster") === undefined && rasterMediaType(local(attr("poster")) ?? "")) {
        edits.push({ start: attrs.poster.startOffset, end: attrs.poster.startOffset + 6, value: "data-artifact-poster" });
      }
      continue;
    }
    if (node.tagName !== "img" || node.parentNode && "tagName" in node.parentNode && node.parentNode.tagName === "picture" ||
        node.attrs.some(a => ["srcset", "data-artifact-raster", "crossorigin", "ismap"].includes(a.name)) ||
        !attrs?.src || !rasterMediaType(local(attr("src")) ?? "")) continue;
    edits.push({ start: attrs.src.startOffset, end: attrs.src.startOffset + 3, value: "data-artifact-raster" },
      { start: tag.endOffset, end: tag.endOffset, value: "<noscript><" + html.slice(tag.startOffset + 1, tag.endOffset).replaceAll("<", "&lt;") + "</noscript>" });
  }
  if (scripted || edits.length) onMedia?.();
  const pieces: string[] = [];
  let cursor = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    pieces.push(html.slice(cursor, edit.start), edit.value);
    cursor = edit.end;
  }
  pieces.push(html.slice(cursor));
  return pieces.join("");
}

function mediaRuntime(root: string, extensions: string[]) {
  const attribute = "data-artifact-raster";
  const scheduled = new WeakSet<Element>();
  const deferred = new WeakSet<Element>();
  const tasks = new WeakMap<Element, { cancel: () => void; ready: Promise<boolean> }>();
  const blobs = new WeakMap<Element, string>();
  const unused = typeof FinalizationRegistry === "function"
    ? new FinalizationRegistry<string>(url => URL.revokeObjectURL(url)) : null;
  function release(el: Element) {
    const blob = blobs.get(el);
    if (blob) { unused?.unregister(el); URL.revokeObjectURL(blob); blobs.delete(el); }
  }
  function eligible(raw: string) {
    let url: URL;
    try { url = new URL(raw, document.baseURI); } catch { return false; }
    return url && url.origin === new URL(document.baseURI).origin && url.pathname.startsWith(root) &&
      !url.search && !url.hash && extensions.includes(url.pathname.slice(url.pathname.lastIndexOf(".")).toLowerCase());
  }
  function load(el: Element, dest: "src" | "poster", raw: string) {
    tasks.get(el)?.cancel();
    const channel = new MessageChannel();
    const previous = el.getAttribute(dest);
    let settle!: (loaded: boolean) => void;
    const ready = new Promise<boolean>(resolve => { settle = resolve; });
    const finish = (loaded: boolean) => { clearTimeout(timer); channel.port1.close(); tasks.delete(el); settle(loaded); };
    const current = () => el.getAttribute(dest) === previous;
    const restore = () => { const valid = current(); if (valid) el.setAttribute(dest, raw); finish(valid); };
    const timer = setTimeout(restore, 2000);
    tasks.set(el, { cancel: () => finish(false), ready });
    channel.port1.onmessage = ({ data }) => {
      if (data === "loading") { clearTimeout(timer); return; }
      if (!(data instanceof Blob) && data !== "denied") { restore(); return; }
      if (!current()) { finish(false); return; }
      release(el);
      if (data === "denied") {
        el.removeAttribute(dest); finish(false);
        if (dest === "src") el.dispatchEvent(new Event("error"));
        return;
      }
      const blob = URL.createObjectURL(data);
      blobs.set(el, blob);
      unused?.register(el, blob, el);
      el.addEventListener("error", () => { if (el.getAttribute(dest) === blob) { release(el); el.setAttribute(dest, raw); } }, { once: true });
      el.setAttribute(dest, blob);
      finish(true);
    };
    const url = new URL(raw, document.baseURI);
    parent.postMessage({ artifactRaster: url.href }, url.origin, [channel.port2]);
  }
  function start(el: Element) {
    deferred.delete(el);
    if (tasks.has(el)) return;
    if (el instanceof HTMLVideoElement) {
      const original = el.getAttribute("data-artifact-preload");
      if (original !== null && el.preload === "none") {
        if (original === "default") el.removeAttribute("preload"); else el.preload = original as HTMLMediaElement["preload"];
      }
      const poster = el.getAttribute("data-artifact-poster");
      if (poster && !el.hasAttribute("poster")) load(el, "poster", poster);
    } else {
      const raw = el.getAttribute(attribute);
      if (raw && !el.hasAttribute("src")) load(el, "src", raw);
    }
  }
  const nearby = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { nearby.unobserve(entry.target); start(entry.target); }
  }, { rootMargin: "300px" });
  function schedule(el: Element) {
    if (scheduled.has(el)) return;
    scheduled.add(el);
    if (el instanceof HTMLVideoElement || el instanceof HTMLImageElement && el.loading === "lazy") { deferred.add(el); nearby.observe(el); }
    else start(el);
  }
  const selector = "img[data-artifact-raster],video[data-artifact-preload],video[data-artifact-poster]";
  document.addEventListener("DOMContentLoaded", () => {
    for (const el of document.querySelectorAll(selector)) schedule(el);
  });

  const inner = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")!;
  Object.defineProperty(Element.prototype, "innerHTML", { ...inner, set(value) {
    if (typeof value !== "string" || !/<img[\s/>]/i.test(value) || !["MAIN", "DIV", "SECTION", "ARTICLE"].includes(this.tagName) ||
        /<(?!\/?(?:img|a|article|section|div|p|span|h[1-6]|details|summary|strong|em|br)(?:\s|\/?>))/i.test(value)) {
      inner.set!.call(this, value); return;
    }
    const template = document.createElement("template");
    inner.set!.call(template, value);
    const images = [...template.content.querySelectorAll("img[src]:not([srcset],[crossorigin],[ismap],[data-artifact-raster])")]
      .filter(img => eligible(img.getAttribute("src")!));
    if (!images.length) { inner.set!.call(this, value); return; }
    for (const img of images) {
      img.setAttribute(attribute, img.getAttribute("src")!);
      img.removeAttribute("src");
    }
    this.replaceChildren(template.content);
    for (const img of images) schedule(img);
  } });
  const imageSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
  const complete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "complete")!;
  Object.defineProperty(HTMLImageElement.prototype, "complete", { ...complete, get() {
    if (!this.hasAttribute("src") && (tasks.has(this) || deferred.has(this))) return false;
    return complete.get!.call(this);
  } });
  Object.defineProperty(HTMLImageElement.prototype, "src", { ...imageSrc, get() {
    const raw = this.getAttribute(attribute);
    if (raw && (!this.hasAttribute("src") || blobs.get(this) === this.getAttribute("src"))) return new URL(raw, document.baseURI).href;
    return imageSrc.get!.call(this);
  }, set(value) {
    tasks.get(this)?.cancel();
    deferred.delete(this);
    if (typeof value === "string" && eligible(value) && !this.closest("picture") && !this.matches("[srcset],[crossorigin],[ismap]")) {
      release(this);
      scheduled.add(this);
      this.setAttribute(attribute, value);
      this.removeAttribute("src");
      if (this.loading === "lazy") { deferred.add(this); nearby.observe(this); } else load(this, "src", value);
    } else {
      nearby.unobserve(this); this.removeAttribute(attribute); release(this);
      imageSrc.set!.call(this, value);
    }
  } });
  const imageDecode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = function() {
    if (this.hasAttribute(attribute) && !this.hasAttribute("src") && !tasks.has(this)) start(this);
    const task = tasks.get(this);
    return task ? task.ready.then(valid => {
      if (!valid) throw new DOMException("Image source changed or unavailable", "EncodingError");
      return imageDecode.call(this);
    }) : imageDecode.call(this);
  };
  new MutationObserver(records => {
    for (const record of records) for (const node of record.removedNodes) {
      if (!(node instanceof Element) || node.isConnected) continue;
      for (const el of [node, ...node.querySelectorAll(selector)]) {
        nearby.unobserve(el); scheduled.delete(el);
      }
    }
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof Element) || !node.isConnected) continue;
      if (node.matches(selector)) schedule(node);
      for (const el of node.querySelectorAll(selector)) schedule(el);
    }
  }).observe(document, { childList: true, subtree: true });
}

export function rasterBootstrap(root: string) {
  return '<script data-artifact-bootstrap>(' + mediaRuntime.toString() + ')(' +
    JSON.stringify(root).replaceAll("<", "\\u003c") + ',' + JSON.stringify(Object.keys(rasterTypes)) + ');</script>';
}
