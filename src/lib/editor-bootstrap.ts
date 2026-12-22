import { EDITOR_PROTOCOL, LEGACY_MESSAGE_PREFIX, markKey, TEXT_MARK } from "@reslope/contracts/editor/protocol";
import { UNEDITABLE_TAGS } from "@reslope/contracts/editor/text-writeback";

export const EDITOR_MARK = "data-reslope-editor";

const names = { protocol: EDITOR_PROTOCOL, legacy: LEGACY_MESSAGE_PREFIX, mark: TEXT_MARK, uneditable: UNEDITABLE_TAGS };

/**
 * Runs inside the sandboxed page being edited. A double-click opens one text for typing, and a save
 * hands the editor a list of changed texts, never markup. The page's own scripts share this realm,
 * so the script runs before them, keeps its own references to the browser functions that carry the
 * private port, and takes edits only from real user events.
 */
function editPage(nonce: string, key: string, { protocol, legacy: legacyPrefix, mark, uneditable }: typeof names) {
  interface Change { el: number; i: number; before: string; text: string; saved: string }
  interface Spot { owner: Element; el: number; i: number }
  type Reason = "unmarked" | "copy" | "replaced" | "structure";
  type Callable = (...args: never[]) => unknown;

  const { apply } = Reflect, { getOwnPropertyDescriptor, values } = Object, host = parent;
  const getter = (type: { prototype: object } | undefined, name: string) =>
    typeof type === "function" ? getOwnPropertyDescriptor((type as { prototype: object }).prototype, name)?.get : undefined;
  const messageData = getter(MessageEvent, "data"), messagePorts = getter(MessageEvent, "ports"), messageSource = getter(MessageEvent, "source");
  const isTrusted = getter(Event, "isTrusted"), stopEvent = Event.prototype.stopImmediatePropagation as Callable | undefined;
  const { postMessage, start, close, addEventListener: listen } = MessagePort.prototype;
  const { observe, takeRecords } = MutationObserver.prototype;
  const read = (get: (() => unknown) | undefined, event: Event, name: string) =>
    get ? apply(get, event, []) : (event as unknown as Record<string, unknown>)[name];
  const stop = (event: Event) => { apply(stopEvent ?? event.stopImmediatePropagation, event, []); };
  const trusted = (event: Event) => read(isTrusted, event, "isTrusted") !== false;

  const wrapper = "data-reslope-editing";
  const changes: Record<string, Change> = Object.create(null);
  const originals: Record<string, Element> = Object.create(null);
  let port: MessagePort | null = null, legacy = false, ready = false, previewing = false;
  let active: Spot & { span: HTMLElement; opened: string } | null = null;
  let stats = { editable: 0, script: 0, structure: 0, copied: 0 };
  let sent: Record<string, string> = {};

  function post(type: string, fields: object = {}) {
    if (port) apply(postMessage, port, [legacy ? { ...fields, nonce, type: legacyPrefix + type } : { ...fields, nonce, protocol, type }]);
  }

  function walk(root: Node, visit: (element: Element) => boolean | void) {
    for (let node: Node | null = root; node;) {
      let next: Node | null = node.nodeType === 1 && visit(node as Element) !== false ? node.firstChild : null;
      for (let up: Node | null = node; !next && up && up !== root; up = up.parentNode) next = up.nextSibling;
      node = next;
    }
  }
  const textsOf = (element: Element) => [...element.childNodes].filter((node): node is Text => node.nodeType === 3);
  const hasWords = (text: Text) => /\S/.test(text.nodeValue ?? "");
  function markOf(element: Node | null) {
    const [owner, el, flags] = (element as Element | null)?.getAttribute?.(mark)?.split(":") ?? [];
    return owner === key && flags ? { el, flags } : null;
  }

  // The element that carried a mark first is the one from the source. Scripts can only copy it later.
  const register = (records: MutationRecord[]) => records.forEach(({ addedNodes }) => addedNodes.forEach(node => walk(node, element => {
    const found = markOf(element);
    if (found) originals[found.el] ??= element;
  })));
  const observer = new MutationObserver(register);
  apply(observe, observer, [document, { childList: true, subtree: true }]);
  register([{ addedNodes: [document.documentElement] as unknown as NodeList } as MutationRecord]);
  function originalOf(el: string): Element | undefined {
    register(apply(takeRecords, observer, []));
    return originals[el];
  }
  const inPage = (element?: Element) => !!element && document.documentElement.contains(element);
  const isCopy = (node: Node | null) => {
    const found = markOf(node);
    return !!found && originalOf(found.el) !== node;
  };

  /** Finds the source position of a text, or says why there is none. It never guesses. */
  function locate(text: Text): Spot | Reason {
    const owner = text.parentElement, found = markOf(owner);
    if (!owner || !found) return "unmarked";
    const original = originalOf(found.el), texts = textsOf(owner), i = texts.indexOf(text);
    if (original !== owner) return inPage(original) ? "copy" : "replaced";
    if (texts.length !== found.flags.length || found.flags[i] !== "1") return "structure";
    // An older editor maps texts with its own parser. Where the two disagree, equal wording could land in the wrong place.
    if (legacy && countText(text.nodeValue ?? "") > 1) return "unmarked";
    return { owner, el: Number(found.el), i };
  }
  function countText(wording: string) {
    const collapse = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();
    let count = 0;
    walk(document.documentElement, element => {
      if (markOf(element) && !isCopy(element)) count += textsOf(element).filter(text => collapse(text.nodeValue) === collapse(wording)).length;
    });
    return count;
  }

  /** Counts what can be edited and why the rest cannot, so the editor can say so before anyone tries. */
  function measure() {
    const counts = { editable: 0, script: 0, structure: 0, copied: 0 };
    const copies = new Set<Node | null>(), lost = new Set<string>();
    walk(document.documentElement, element => {
      if (uneditable.includes(element.tagName.toLowerCase())) return false;
      const found = markOf(element), copy = isCopy(element), texts = textsOf(element), words = texts.filter(hasWords).length;
      // A cloned container often has no mark of its own, only marked children.
      if (copy || copies.has(element.parentNode) || [...element.childNodes].some(isCopy)) copies.add(element);
      if (!found) counts.script += copies.has(element) ? 0 : words;
      else if (!copy) texts.forEach((text, i) => {
        if (hasWords(text)) counts[texts.length === found.flags.length && found.flags[i] === "1" ? "editable" : "structure"]++;
      });
      else if (!inPage(originalOf(found.el)) && !lost.has(found.el)) { lost.add(found.el); counts.copied += words; }
    });
    stats = counts;
    if (ready) post("stats", stats);
  }

  const reportDirty = () => {
    const spot = active && `${active.el}:${active.i}`;
    let count = active && active.span.textContent !== (changes[spot!]?.saved ?? active.opened) ? 1 : 0;
    for (const id in changes) if (id !== spot && changes[id].text !== changes[id].saved) count++;
    post("dirty", { count });
  };

  function open(text: Text, { owner, el, i }: Spot, from: number, to: number) {
    const span = document.createElement("span");
    span.setAttribute(wrapper, "");
    owner.replaceChild(span, text);
    span.appendChild(text);
    try { span.contentEditable = "plaintext-only"; } catch { span.contentEditable = "true"; }
    active = { span, owner, el, i, opened: text.nodeValue ?? "" };
    span.focus();
    try { window.getSelection()?.setBaseAndExtent(text, from, text, to); } catch { /* the caret stays where the browser put it */ }
  }

  function finish(revert: boolean) {
    if (!active) return;
    const { span, el, i, opened } = active, id = `${el}:${i}`;
    const text = revert ? opened : span.textContent ?? "";
    active = null;
    span.parentNode?.replaceChild(document.createTextNode(text), span);
    if (changes[id]) changes[id].text = text;
    else if (text !== opened) changes[id] = { el, i, before: opened, text, saved: opened };
    reportDirty();
  }

  /** Typing done after the save was sent stays unsaved. */
  function settle(id: string, text: string) {
    const change = changes[id];
    if (!change) return;
    change.saved = text;
    if (!legacy) return;
    change.before = text; // an older editor writes the next save into the source it just saved
    if (change.text === text) delete changes[id];
  }

  function textAt(event: MouseEvent): Text | null {
    const point = document.caretPositionFromPoint?.(event.clientX, event.clientY)?.offsetNode;
    if (point?.nodeType === 3) return point as Text;
    return event.target ? textsOf(event.target as Element).find(hasWords) ?? null : null;
  }

  const onUser = <K extends keyof DocumentEventMap>(type: K, handle: (event: DocumentEventMap[K]) => void) =>
    document.addEventListener(type, event => { if (trusted(event)) handle(event); }, true);

  onUser("dblclick", event => {
    if (previewing || active?.span.contains(event.target as Node)) return;
    const selection = window.getSelection(), selected = selection?.anchorNode?.nodeType === 3 ? selection.anchorNode as Text : null;
    const text = selected ?? textAt(event);
    if (!text || !hasWords(text)) return;
    const [from, to] = selection && selected && selection.focusNode === selected
      ? [selection.anchorOffset, selection.focusOffset] : [0, text.nodeValue!.length];
    finish(false); // puts the previous text back, so the texts of this element count as in the source again
    const spot = locate(text);
    if (typeof spot === "string") return post("unmappable", { reason: spot });
    event.preventDefault();
    stop(event);
    open(text, spot, from, to);
  });
  onUser("input", () => { if (active) reportDirty(); });
  onUser("focusout", event => { if (active?.span.contains(event.target as Node)) finish(false); });
  onUser("keydown", event => {
    // Enter and Escape belong to the input method while it composes a character.
    if (!active || event.isComposing || event.keyCode === 229 || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    stop(event);
    finish(event.key === "Escape");
  });
  // Leaving the page would drop unsaved text. Links within it still work. This comes first because an open text can sit inside a link.
  document.addEventListener("click", event => {
    const link = (event.target as Element | null)?.closest?.("a[href]");
    if (link && !link.getAttribute("href")!.startsWith("#")) event.preventDefault();
  }, true);
  document.addEventListener("submit", event => event.preventDefault(), true);

  // While a text is open the page gets no keys or clicks: a slide deck would turn the page on every space.
  for (const type of ["keydown", "keypress", "keyup", "click", "mousedown", "mouseup", "pointerdown", "pointerup", "contextmenu"]) {
    document.addEventListener(type, event => { if (active) stop(event); }, true);
  }
  onUser("paste", event => {
    if (!active?.span.contains(event.target as Node)) return;
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain").replace(/[\r\n]+/g, " ");
    if (!text) return;
    // Deprecated, yet still the only insertion that Undo can take back.
    try { if (document.execCommand("insertText", false, text)) return; } catch { /* insert by hand below */ }
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null;
    if (range) {
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
    } else active.span.append(text);
    reportDirty();
  });

  function receive(event: Event) {
    const data = read(messageData, event, "data") as Record<string, unknown> | null;
    if (data?.nonce !== nonce || !legacy && data.protocol !== protocol) return;
    const type = legacy ? String(data.type).replace(legacyPrefix, "") : data.type;
    if (type === "save") {
      finish(false);
      sent = {};
      for (const id in changes) sent[id] = changes[id].text;
      post("patch", { patches: values(changes) });
    } else if (type === "saved") {
      if (legacy) for (const id of (data.keys as string[] | undefined) ?? []) settle(id, sent[id]);
      else for (const { el, i, text } of data.patches as Change[]) settle(`${el}:${i}`, text);
      reportDirty();
    } else if (type === "mode") {
      previewing = !!(data.preview ?? data.play);
      if (previewing) { finish(false); window.focus(); }
      post("mode", legacy ? { previewing, playing: previewing } : { preview: previewing });
    }
  }

  // Capture, and registered first: no listener of the page runs before this one, so none ever sees the port.
  window.addEventListener("message", event => {
    if (!trusted(event) || read(messageSource, event, "source") !== host) return;
    const data = read(messageData, event, "data") as Record<string, unknown> | null;
    const old = data?.type === legacyPrefix + "ping";
    if (data?.nonce !== nonce || !old && (data.protocol !== protocol || data.type !== "ping")) return;
    const next = (read(messagePorts, event, "ports") as MessagePort[])[0];
    if (!next) return;
    stop(event);
    if (port) apply(close, port, []);
    port = next;
    legacy = old;
    apply(listen, port, ["message", receive]);
    apply(start, port, []);
    announce();
  }, true);

  function announce() {
    if (!ready) return;
    post("ready");
    post("stats", stats);
  }
  function boot() {
    const style = document.createElement("style");
    style.textContent = `[${mark}]{cursor:text}[${mark}]:hover{outline:1px dashed rgba(22,160,106,.6);outline-offset:2px}`
      + `[${wrapper}]{outline:2px solid #16a06a;outline-offset:2px;background:rgba(22,160,106,.10)}[${wrapper}]:focus{outline-color:#0d7f52}`;
    (document.head ?? document.documentElement).appendChild(style);
    measure();
    ready = true;
    announce();
    // Page scripts often build text on load, so the counts are only final after it.
    const later = () => { setTimeout(measure); };
    if (document.readyState === "complete") later(); else window.addEventListener("load", later);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
}

export function editorBootstrapScript(nonce: string): string {
  return `(${editPage.toString()})(${JSON.stringify(nonce)},${JSON.stringify(markKey(nonce))},${JSON.stringify(names)});`;
}
