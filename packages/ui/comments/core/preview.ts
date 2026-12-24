import {
  COMMENT_LOCATION_FLASH_MS, PREVIEW_MARKERS, previewCommentEventSchema, type CommentAnchor, type CommentScope, type PreviewCommentCommand,
  type PreviewCommentEvent, type PreviewKey, type PreviewPlace,
} from "@reslope/contracts/discussions/contracts";
import { sameCommentScope } from "@reslope/contracts/discussions/permissions";
import type { FeedClock } from "./feed";
import { followed } from "./poll";

export interface CommentMarker { threadId: string; anchor: CommentAnchor }
interface Point { x: number; y: number }
/** The frame that shows an artifact. Its page is untrusted: it can read every command and imitate every event. */
export interface PreviewFrame {
  scope: CommentScope;
  post(message: PreviewCommentCommand): void;
  /** A usable path of a file in the artifact, or null. */
  canonical(path: string): string | null;
  /** Turns a point in the page into one in the window. */
  inWindow(point: Point): Point;
  /** How much of the frame the reader's bar and sheet cover. */
  covered(): { top: number; bottom: number };
  /** A shortcut was pressed in the page. */
  pressed(key: PreviewKey): void;
}
export interface PreviewStatus {
  /** The scope this status is about. */
  scope: CommentScope | null;
  /** The page answered, and this is its file. */
  ready: boolean; filePath: string | null;
  /** The page has loaded and does not answer. */
  unavailable: boolean;
  /** The reader is choosing a position, or has chosen one. */
  selecting: boolean; selected: CommentAnchor | null;
  /** Where in the window that happened. */
  position: Point | null;
  /** Whether the page found the place of the comment that it was told to point at. */
  outcome: "exact" | "approximate" | "missing" | null;
}

interface Pointing { marker: CommentMarker; path: string | null; at: number; answered: boolean }

/** Places for every marker fit into this, and all markers into the megabyte that the page accepts. */
const LARGEST_EVENT = 256 * 1024, LARGEST_MARKERS = 900 * 1024;
/** A page that is still loading may not listen yet, so it is asked again: quickly at first, and only this often once it has loaded. */
const ASKS = 8, SOON = 300, LATER = 1000;
const atRest = { ready: false, filePath: null, unavailable: false, selecting: false, selected: null, outcome: null } satisfies Partial<PreviewStatus>;

function parseEvent(data: unknown): PreviewCommentEvent | null {
  try { if (JSON.stringify(data).length > LARGEST_EVENT) return null; } catch { return null; }
  return previewCommentEventSchema.safeParse(data).data ?? null;
}

/** Talks to the page in the preview. Each load gets a new channel, so nothing from an earlier page counts. */
export function createPreview(clock: Pick<FeedClock, "now" | "after">, newChannel: () => string) {
  const state = followed<PreviewStatus>({ scope: null, position: null, ...atRest });
  /** Where the comments are in the page. It changes with every scroll, so it is followed on its own. */
  const places = followed<PreviewPlace[]>([]);
  const update = (change: Partial<PreviewStatus>) => state.set({ ...state.getState(), ...change });
  let frame: PreviewFrame | null = null, channel: string | null = null;
  let stopAsking = () => {};
  /** Set while the page has yet to answer: the only file whose answer counts, if one is named. */
  let awaited: { path: string | null } | null = null;
  let markers: { markers: CommentMarker[]; visible: boolean } = { markers: [], visible: false };
  let offer = { enabled: false, label: "" };
  /** The comment that was pointed at last. Its pin shows for a moment even when the others are hidden. */
  let pointing: Pointing | null = null;
  /** What the page was doing when it loaded. The same page goes on with it: a page can answer before it has finished loading. */
  let interrupted: { pointing: Pointing | null; path: string | null } | null = null;

  const isFlashing = (at: number) => clock.now() - at < COMMENT_LOCATION_FLASH_MS;
  function send(command: PreviewCommentCommand["command"]) {
    if (frame && channel) frame.post({ protocol: "artifact-comments", schemaVersion: 1, channelId: channel, scope: frame.scope, command });
  }
  function hangUp() { stopAsking(); awaited = null; channel = null; if (places.getState().length) places.set([]); }

  function connect(path: string | null, loaded: boolean) {
    if (!frame) return;
    const { selecting, filePath } = state.getState();
    interrupted = path === null ? { pointing, path: filePath } : null;
    pointing = null;
    hangUp();
    channel = newChannel();
    awaited = { path };
    update({ ...atRest, scope: frame.scope, selecting: selecting && path === null });
    let asked = 0;
    const ask = () => {
      if (loaded && asked === ASKS) { awaited = null; update({ unavailable: true, selecting: false }); return; }
      asked++;
      // The first command on a channel opens it.
      send({ type: "markers", ...markers });
      stopAsking = clock.after(loaded || asked < ASKS ? SOON : LATER, ask);
    };
    ask();
  }
  function pointAt(next: Pointing) {
    pointing = { ...next, answered: false };
    send({ type: "locate", ...next.marker, covered: frame?.covered() });
  }
  function answered(filePath: string | undefined) {
    const path = filePath === undefined ? null : frame!.canonical(filePath);
    if (!awaited || (awaited.path !== null && awaited.path !== path)) return;
    stopAsking();
    awaited = null;
    const before = interrupted, samePage = before !== null && path !== null && before.path === path;
    const selecting = samePage && state.getState().selecting;
    interrupted = null;
    update({ ready: true, filePath: path, selecting });
    send({ type: "text-selection", ...offer });
    if (selecting) send({ type: "select" });
    if (samePage && before.pointing && (markers.visible || isFlashing(before.pointing.at))) pointAt(before.pointing);
  }
  /** The comments that the page was told about. */
  let told: ReadonlySet<string> = new Set();
  const isKnown = ({ threadId }: PreviewPlace) => told.has(threadId) || pointing?.marker.threadId === threadId;
  /** As many markers as the page takes. The first ones matter most. */
  function fitting(all: CommentMarker[]) {
    let size = 0;
    const end = all.findIndex((marker, index) => index === PREVIEW_MARKERS || (size += JSON.stringify(marker).length + 1) > LARGEST_MARKERS);
    return end < 0 ? all : all.slice(0, end);
  }

  return {
    ...state, places: { getState: places.getState, subscribe: places.subscribe },
    /** Follows a frame until the result is called. Nothing is asked before `load` or `navigate`. */
    open(next: PreviewFrame) {
      frame = next;
      return () => {
        send({ type: "cancel" });
        hangUp();
        frame = pointing = interrupted = null;
      };
    },
    /** The frame shows a page. `loaded`: it has finished loading. */
    load(loaded: boolean) { connect(null, loaded); },
    /** The frame is about to show this file. With null, whatever it shows does not count until it has loaded. */
    navigate(path: string | null) {
      if (!frame) return;
      if (path !== null) { connect(path, false); return; }
      hangUp();
      pointing = interrupted = null;
      update({ ...atRest, scope: frame.scope });
    },
    /** A message from the window of the frame. */
    receive(data: unknown) {
      const message = parseEvent(data);
      if (!message || !frame || message.channelId !== channel || !sameCommentScope(message.scope, frame.scope)) return;
      const { event } = message, { ready, selecting } = state.getState();
      // The page that is being left hears the questions too, and may still show its pins.
      if (!ready && event.type !== "ready") return;
      const position = "position" in event && event.position ? frame.inWindow(event.position) : null;
      switch (event.type) {
        case "ready": answered(event.filePath); break;
        case "cancelled": if (selecting) update({ selecting: false }); break;
        case "selected": if (selecting) update({ selecting: false, selected: event.anchor, position }); break;
        case "text-selected": if (offer.enabled) update({ selecting: false, selected: event.anchor, position }); break;
        case "places": places.set(event.places.filter(isKnown)); break;
        case "key": frame.pressed(event.key); break;
        case "located":
          if (pointing?.answered !== false || pointing.marker.threadId !== event.threadId) break;
          pointing.answered = true;
          update({ outcome: event.outcome });
      }
    },
    select() { update({ selecting: true, outcome: null }); send({ type: "select" }); },
    cancel() { update({ selecting: false, selected: null, outcome: null }); send({ type: "cancel" }); },
    locate(marker: CommentMarker) {
      update({ outcome: null });
      pointAt({ marker, path: state.getState().filePath, at: clock.now(), answered: false });
    },
    /** Offers a comment on the words that the reader selects in the page. */
    offerWords(enabled: boolean, label: string) { offer = { enabled, label }; send({ type: "text-selection", ...offer }); },
    showMarkers(all: CommentMarker[], visible: boolean) {
      const next = { markers: fitting(all), visible };
      if (JSON.stringify(next) === JSON.stringify(markers)) return;
      if (markers.visible && !visible) { pointing = null; if (interrupted) interrupted.pointing = null; update({ outcome: null }); }
      markers = next;
      told = new Set(next.markers.map(({ threadId }) => threadId));
      send({ type: "markers", ...markers });
    },
  };
}
