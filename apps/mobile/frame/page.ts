import { bindArtifactHost } from "@reslope/artifact-host";
import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import type { CommentComposerTarget } from "@reslope/contracts/discussions/contracts";
import { ARTIFACT_CANVAS_FIELD, canvasColorFromMessage, FRAME_MESSAGES } from "@reslope/contracts/preview-canvas";
import { downloadLimits } from "@reslope/contracts/artifact-data-runtime";
import { savedFile } from "@reslope/contracts/package-contract";
import { platformDestination } from "@reslope/contracts/preview-navigation";
import type { FromPage, ToPage } from "../src/artifact-bridge";
import { longestPlaces, longestWord } from "../src/comment-words";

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
let nonce = "", last = 0, address = "", renewed = "", part = 0, below = false, shown = false;
/** A page of the artifact has begun, and has not loaded yet. */
let begun = false;
/** The frame has loaded, and no page of the artifact said that it began. */
let silent = false;
/** Ends the wait for that word. Only the last load counts. */
let waiting = 0;
/** When the policy last refused to load something in the frame. */
let refused = -Infinity;
/** The frame has a file of its own, for example a picture. It cannot say what it needs. */
let file = false;

function tell(message: FromPage) {
  window.ReactNativeWebView?.postMessage(JSON.stringify({ nonce, id: ++last, ...message }));
  return last;
}

const operations: Record<string, string> = { "/data": "discover", "/data/read": "read", "/data/write": "write", "/data/freshness": "freshness", "/data/runtime": "runtime", "/data/runtime/publish": "publish", "/events": "events" };

/** The host asks with an address. The app gets the name of the operation, and knows by itself which artifact it is for. */
const request = ((asked: string, { body, headers, signal }: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
  const op = operations[asked.replace(/^\/api\/v1\/artifacts\/[^/?]+|\?.*$/g, "")], sent = new Headers(headers);
  if (!op) throw new TypeError("The app does not do this");
  // The app would not even read it.
  if (op === "publish" && new Blob([String(body)]).size > downloadLimits.maxBytes) return resolve(Response.json({ code: "quota_exceeded", error: "The app publishes at most 10 MB of text" }, { status: 413 }));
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

/** Asks the app itself for something, and gives the status of its answer. */
const ask = (message: FromPage) => new Promise<number>((resolve, reject) => {
  const id = tell(message);
  calls.set(id, answer => {
    calls.delete(id);
    if ("status" in answer && answer.status) resolve(answer.status);
    else reject(new TypeError("There was no answer"));
  });
});

/** Which page of the artifact the frame shows, as the server's script for comments in it says. Nothing if it has none. */
const shownFile = () => new Promise<string | undefined>(resolve => {
  const channelId = Array.from(crypto.getRandomValues(new Uint8Array(18)), byte => byte.toString(16).padStart(2, "0")).join(""), timer = setTimeout(done, 2000);
  function done(file?: string) {
    clearTimeout(timer);
    window.removeEventListener("message", hear);
    resolve(file);
  }
  function hear({ source, data }: MessageEvent) {
    if (source === frame.contentWindow && data?.protocol === "artifact-comments" && data.channelId === channelId && data.event?.type === "ready") done(data.event.filePath);
  }
  window.addEventListener("message", hear);
  post({ protocol: "artifact-comments", schemaVersion: 1, channelId, scope: { siteId: "this", versionId: "this", entry: { kind: "main" } }, command: { type: "markers", markers: [], visible: false } });
});

/** The app asks that script something now, in this turn of `comments` in the app's bridge. */
let asks = false, turn = 0;
/** What the script has said since the app last heard it, while the app follows its pins: with each step of a scroll it says where they are, and only the last word of each kind counts. */
let words: { ready?: object; places?: object } = {}, passing = 0, seen = "";
/** Which page the script then said that it is. */
let page: string | undefined;

/** What the window shows, as `fetchView` of the app has it, but counted from the frame. The page can zoom in, and the frame can begin below the clock. */
function view() {
  const { pageLeft, pageTop, width } = visualViewport!, { left, top } = frame.getBoundingClientRect(), { clientWidth, clientHeight } = document.documentElement;
  return [pageLeft - scrollX - left, pageTop - scrollY - top, width, clientWidth, clientHeight];
}
function pass() {
  const now = view(), text = JSON.stringify(now);
  const { ready, places } = words, said = [ready, places].filter(word => word !== undefined);
  if (said.length || text !== seen) tell({ op: "comments", turn, said: [now, ...said] });
  seen = text;
  words = {};
}
/** Hears the script from now on, or no more. */
function listen(now: boolean, follow = false) {
  asks = now;
  if (follow === passing > 0) return;
  clearInterval(passing);
  passing = follow ? window.setInterval(pass, 100) : 0;
  words = {};
  seen = "";
  page = undefined;
}
/** The page that the app asked is not there any more. */
function gone() {
  if (asks) tell({ op: "comments", turn, said: null });
  listen(false);
}

/** The app opens its comments for the place that the artifact names. */
async function compose(target: CommentComposerTarget | undefined, signal: AbortSignal) {
  // The script for comments speaks with one at a time. While the app follows its pins, it has said already which page it is.
  const file = passing ? page : asks ? undefined : await shownFile();
  return file !== undefined && !signal.aborted && await ask({ op: "compose", file, target }) === 200;
}

/** The last save that the app was asked for. */
let saving = 0;

/** The app asks the person. The signal comes with every end of the request, so also when the parts are not to follow. */
function confirmDownload(name: string, size: number, signal: AbortSignal) {
  const answer = ask({ op: "save", name, size }), id = saving = last;
  signal.addEventListener("abort", () => tell({ op: "stop", call: id }));
  return answer.then(status => status === 200);
}

/** The app gets the file in parts, the next one when it has the one before. It knows from the size which one is the last. */
async function save(file: Blob) {
  const id = saving;
  let status = 202;
  for (let at = 0; status === 202; at += part) status = await ask({ op: "part", save: id, at, data: await base64(file.slice(at, at + part)) });
  return status === 200;
}

const base64 = (bytes: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(bytes);
});

/** What is behind the clock, and behind a page that has no color itself. */
function paint(background: string, colorScheme = "") {
  Object.assign(document.documentElement.style, { background, colorScheme });
}

/** The page scrolls away under the clock, or starts below it if it says that it needs to. */
function makeRoom() {
  const height = clock.getBoundingClientRect().height, above = below || file ? height : 0;
  document.body.style.paddingTop = `${above}px`;
  post({ type: FRAME_MESSAGES.space, inside: height - above, above });
}

window.addEventListener("message", ({ source, data }) => {
  if (source !== frame.contentWindow || !address || data === null || typeof data !== "object") return;
  if (ARTIFACT_CANVAS_FIELD in data) {
    // Every page of the artifact says this first, and starts without what the one before was told.
    if (!shown) tell({ op: "shown" });
    shown = true;
    file = false;
    // An older server, and a copy from one, gives some colors as they are written, such as oklch(). Nothing for these, and nothing of the page or file before.
    paint(canvasColorFromMessage(data[ARTIFACT_CANVAS_FIELD]) ?? "");
    if (renewed) post({ type: FRAME_MESSAGES.address, url: renewed });
    makeRoom();
  } else if (data.type === FRAME_MESSAGES.stays) {
    below = data.stays === true;
    makeRoom();
  } else if (data.type === "artifact:platform-navigation-ready") {
    // Every page of the artifact says this once, at its start. A short one can have loaded before the word is here.
    begun = true;
    gone();
    if (silent) frame.dispatchEvent(new Event("load"));
    post({ type: "artifact:platform-navigation-enabled", files: true });
  } else if (data.protocol === "artifact-comments") {
    // The artifact can post anything.
    const kind = data.event?.type;
    if (!asks || JSON.stringify(data).length > (passing && kind === "places" ? longestPlaces : longestWord)) return;
    if (!passing) tell({ op: "comments", turn, said: [data] });
    else if (kind === "places") words.places = data;
    else if (kind === "ready") {
      words.ready = data;
      page = data.event.filePath;
    }
  } else if (data.type === "artifact:external-navigation") tell({ op: "link", address: data.url });
  else if (data.type === "artifact:platform-navigation") {
    // A page of the server, seen from where that is mounted.
    const path = platformDestination(data.path);
    if (path) tell({ op: "link", address: address.replace(/\/api\/preview\/.*$/, "") + path });
  } else if (data.type === "artifact:file-download") {
    const path = savedFile(data.path);
    if (path) tell({ op: "file", path });
  }
});

/**
 * A load without a word is no page of the artifact: the server's 404, a plain file, or a move that the policy refused. An iPhone leaves
 * the artifact where it is then, so the host does not hear of it and goes on answering.
 */
function onLoad(event: Event) {
  clearTimeout(waiting);
  silent = !begun;
  begun = false;
  if (!silent) return;
  event.stopImmediatePropagation();
  const loaded = performance.now();
  waiting = window.setTimeout(() => {
    if (silent) {
      // The word that the policy refused a move can come after the load: on an iPhone always, on a busy phone with Android sometimes.
      const left = loaded - refused < 1000;
      tell({ op: "empty", left });
      file = !left;
      // Its pins would lie over the file. A question ends by itself.
      if (file && passing) gone();
      // As the system shows a file by itself, dark on a dark phone.
      if (file) paint("Canvas", "light dark");
      makeRoom();
    }
    silent = false;
  }, 300);
}

document.addEventListener("securitypolicyviolation", ({ effectiveDirective }) => { if (effectiveDirective === "frame-src") refused = performance.now(); });

window.artifactPage = message => {
  if ("start" in message) {
    ({ nonce, address, part } = message.start);
    frame.addEventListener("load", onLoad); // before the host's own
    // The app knows the artifact and the version, and takes neither from here.
    bindArtifactHost(frame, { binding: message.start.binding, slug: "this", versionId: "this", commentComposer: { current: compose }, confirmDownload, save }, request);
    new ResizeObserver(makeRoom).observe(clock);
    frame.src = address;
  } else if ("renew" in message) {
    renewed = message.renew;
    post({ type: FRAME_MESSAGES.address, url: renewed });
  } else if ("comments" in message) {
    turn = message.turn;
    listen(message.comments !== null, message.follow);
    if (message.comments) post(message.comments);
  } else calls.get(message.id)?.(message);
};
