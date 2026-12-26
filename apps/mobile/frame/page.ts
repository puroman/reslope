import { bindArtifactHost } from "@reslope/artifact-host";
import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import { ARTIFACT_CANVAS_FIELD, canvasColorFromMessage, FRAME_MESSAGES } from "@reslope/contracts/preview-canvas";
import { platformDestination } from "@reslope/contracts/preview-navigation";
import type { FromPage, ToPage } from "../src/artifact-bridge";

// The app's own page around an artifact that uses shared data. It runs under the server's address, with the artifact in a
// frame that can reach nothing of it. `bun run frame` builds it into `src/artifact-page.ts`.

type Answer = Extract<ToPage, { id: number }>;
declare global {
  interface Window {
    /** The way to the app. Only this page has it. */
    ReactNativeWebView?: { postMessage(message: string): void };
    /** The way back: the app calls it. */
    artifactPage: (message: ToPage) => void;
  }
}

const frame = document.querySelector("iframe")!, clock = document.querySelector("i")!;
const calls = new Map<number, (answer: Answer) => void>();
let nonce = "", last = 0, address = "", renewed = "", below = false, shown = false;

function tell(message: FromPage) {
  window.ReactNativeWebView?.postMessage(JSON.stringify({ nonce, id: ++last, ...message }));
  return last;
}

const operations: Record<string, string> = { "/data": "discover", "/data/read": "read", "/data/write": "write", "/data/freshness": "freshness", "/data/runtime": "runtime", "/events": "events" };

/** The host asks with an address. The app gets the name of the operation, and knows by itself which artifact it is for. */
const request = ((asked: string, { body, headers, signal }: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
  const op = operations[asked.replace(/^\/api\/v1\/artifacts\/[^/?]+|\?.*$/g, "")], sent = new Headers(headers);
  if (!op) throw new TypeError("The app does not do this");
  let events: ReadableStreamDefaultController | undefined;
  const id = tell({ op, ...body != null && { body: JSON.parse(String(body)) }, ...op === "write" && { binding: sent.get(dataPageWriteHeader), key: sent.get("idempotency-key") } });
  const done = () => { calls.delete(id); signal?.removeEventListener("abort", stop); };
  function stop() {
    done();
    tell({ op: "stop", call: id });
    const ended = new DOMException("Stopped", "AbortError");
    events?.error(ended);
    reject(ended);
  }
  signal?.addEventListener("abort", stop);
  calls.set(id, answer => {
    if ("event" in answer) return events?.enqueue(new TextEncoder().encode(`event: ${answer.event}\n\n`));
    if ("end" in answer) { done(); return events?.close(); }
    // The stream broke off. The host opens another one only if it hears of that.
    if (events) { done(); return events.error(new TypeError("The events ended")); }
    const { status, headers, body, events: stream } = answer;
    if (!stream) done();
    if (!status) return reject(new TypeError("There was no answer"));
    resolve(new Response(stream ? new ReadableStream({ start: controller => { events = controller; } }) : body || null,
      { status, headers: { ...headers, ...stream && { "content-type": "text/event-stream" } } }));
  });
})) as typeof fetch;

const post = (message: object) => frame.contentWindow!.postMessage(message, "*");

/** The page scrolls away under the clock, or starts below it if it says that it needs to. */
function makeRoom() {
  const height = clock.getBoundingClientRect().height, above = below ? height : 0;
  document.body.style.paddingTop = `${above}px`;
  post({ type: FRAME_MESSAGES.space, inside: height - above, above });
}

window.addEventListener("message", ({ source, data }) => {
  if (source !== frame.contentWindow || !address || data === null || typeof data !== "object") return;
  if (ARTIFACT_CANVAS_FIELD in data) {
    // Every page of the artifact says this first, and starts without what the one before was told.
    if (!shown) tell({ op: "shown" });
    shown = true;
    const color = canvasColorFromMessage(data[ARTIFACT_CANVAS_FIELD]);
    if (color) document.documentElement.style.background = color;
    if (renewed) post({ type: FRAME_MESSAGES.address, url: renewed });
    makeRoom();
  } else if (data.type === FRAME_MESSAGES.stays) {
    below = data.stays === true;
    makeRoom();
  } else if (data.type === "artifact:platform-navigation-ready") post({ type: "artifact:platform-navigation-enabled" });
  else if (data.type === "artifact:external-navigation") tell({ op: "link", address: data.url });
  else if (data.type === "artifact:platform-navigation") {
    // A page of the server, seen from where that is mounted.
    const path = platformDestination(data.path);
    if (path) tell({ op: "link", address: address.replace(/\/api\/preview\/.*$/, "") + path });
  }
});

window.artifactPage = message => {
  if ("start" in message) {
    ({ nonce, address } = message.start);
    // The app knows the artifact and the version, and takes neither from here.
    bindArtifactHost(frame, { binding: message.start.binding, slug: "this", versionId: "this" }, request);
    new ResizeObserver(makeRoom).observe(clock);
    // Something came that is no page of an artifact, such as the server's 404. Without an answer there may be no word of it at all.
    frame.addEventListener("load", () => { setTimeout(() => { if (!shown) tell({ op: "empty" }); }, 1000); });
    frame.src = address;
  } else if ("renew" in message) {
    renewed = message.renew;
    post({ type: FRAME_MESSAGES.address, url: renewed });
  } else calls.get(message.id)?.(message);
};
