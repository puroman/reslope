import { afterEach } from "vitest";
// @ts-expect-error The installed jsdom package has no declarations.
import { JSDOM } from "jsdom";
import { editorBootstrapScript } from "@/lib/editor-bootstrap";
import { EDITOR_PROTOCOL, LEGACY_MESSAGE_PREFIX, markKey, TEXT_MARK } from "@reslope/contracts/editor/protocol";

export const nonce = "station-schedule-395168";
export const mark = (id: number, bits = "1") => `${TEXT_MARK}="${markKey(nonce)}:${id}:${bits}"`;
export const line = (id: number, text: string) => `<p ${mark(id)}>${text}</p>`;
export type Change = { el: number; i: number; text: string; before: string; saved: string };
type Reply = {
  type: string; nonce: string; protocol?: string; patches?: Change[];
  count?: number; reason?: string; preview?: boolean;
};
type Fields = Record<string, unknown>;

export async function settle() {
  // Allow a port request, a zero-delay load callback and their replies to run.
  await new Promise<void>(resolve => setImmediate(resolve));
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await new Promise<void>(resolve => setImmediate(resolve));
}

const cleanups: Array<() => void> = [];
afterEach(() => { for (const dispose of cleanups.splice(0)) dispose(); });

export async function sandbox(html: string, options: { loading?: boolean; legacy?: boolean } = {}) {
  const win: Window & typeof globalThis = new JSDOM("<!doctype html><body>" + html).window;
  const doc = win.document;
  const channels: MessageChannel[] = [];
  cleanups.push(() => {
    for (const { port1, port2 } of channels) { port1.close(); port2.close(); }
    win.close();
  });
  // Drive parser completion and load explicitly, after jsdom's own lifecycle.
  if (doc.readyState !== "complete") await new Promise<void>(resolve => win.addEventListener("load", () => resolve()));
  if (options.loading) Object.defineProperty(doc, "readyState", { value: "loading" });
  win.focus = () => {};
  const host = {} as Window;
  const gestures = new WeakSet<object>();
  // Script-created events are untrusted in jsdom. Only events issued by this driver
  // get the browser's trusted bit. Dispatch and propagation still use the real DOM.
  class InputEvent {
    get isTrusted() { return gestures.has(this); }
  }
  Object.assign(InputEvent.prototype, { stopImmediatePropagation: win.Event.prototype.stopImmediatePropagation });
  // The window uses jsdom events and the port uses Node events with different getters.
  class Message {
    get ports() { return (this as unknown as MessageEvent).ports; }
    get source() { return (this as unknown as MessageEvent).source; }
    get data() { return (this as unknown as MessageEvent).data; }
  }
  const run = new Function("window", "document", "parent", "Event", "MessageEvent", "MessagePort", "MutationObserver",
    editorBootstrapScript(nonce));
  run(win, doc, host, InputEvent, Message, MessagePort, win.MutationObserver);

  function fire(target: EventTarget, type: string, fields: Fields = {}, user = true) {
    const event = Object.assign(new win.Event(type, { bubbles: true, cancelable: true }), fields);
    if (user) gestures.add(event);
    target.dispatchEvent(event);
    return event;
  }
  const tag = (type: string) => options.legacy ? LEGACY_MESSAGE_PREFIX + type : type;
  const packet = (type: string, fields: Fields = {}) =>
    ({ nonce, type: tag(type), ...(!options.legacy && { protocol: EDITOR_PROTOCOL }), ...fields });

  function connect({ source = host, trusted = true, fields = {}, transfer = true } = {}) {
    const channel = new MessageChannel();
    channels.push(channel);
    const inbox: Reply[] = [];
    const port = channel.port1;
    port.onmessage = event => inbox.push(event.data);
    const greeting = new win.MessageEvent("message", {
      source, data: packet("ping", fields), ports: transfer ? [channel.port2] : [],
    });
    if (trusted) gestures.add(greeting);
    win.dispatchEvent(greeting);
    function last(type: string) {
      const reply = inbox.slice().reverse().find(message => message.type === tag(type));
      if (!reply) throw new Error("No reply of type " + tag(type));
      return reply;
    }
    async function send(type: string, fields?: Fields) {
      port.postMessage(packet(type, fields));
      await settle();
    }
    async function save() {
      await send("save");
      return last("patch").patches!;
    }
    return { port, inbox, last, send, save };
  }

  const active = () => doc.querySelector<HTMLElement>("[data-reslope-editing]");
  function click(target: Element) {
    win.getSelection()?.removeAllRanges();
    return fire(target, "dblclick", { clientX: 1, clientY: 1 });
  }
  function open(target: Element) {
    click(target);
    const span = active();
    if (!span) throw new Error("Expected an open passage");
    return span;
  }
  function type(target: Element, text: string) {
    const span = open(target);
    span.textContent = text;
    fire(span, "input");
    return span;
  }
  function edit(target: Element, text: string) {
    fire(type(target, text), "keydown", { key: "Enter" });
  }
  return { win, doc, body: doc.body, connect, fire, click, active, open, type, edit };
}

export async function editor(html = line(1, "站台"), legacy = false) {
  const frame = await sandbox(html, { legacy });
  const link = frame.connect();
  await settle();
  return { ...frame, ...link };
}
