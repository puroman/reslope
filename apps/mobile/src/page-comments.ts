import type { CommentAnchor, PreviewCommentCommand, PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { createPreview, type CommentMarker } from "@reslope/ui/comments/core/preview";
import { longestWord } from "./comment-words";

/** The app asks the page of an artifact to let the person choose a place, or to go to the one in `find`. `covered`: so much of it lies under the controls
    and the comments then. */
export interface PageQuestion { find?: CommentAnchor; covered?: { top: number; bottom: number } }
/** `elsewhere`: the place is in another file than the one on the screen. `ended`: the page has gone on or stopped the choice, never said a word, or the
    person has seen the place that was found. */
export type PageAnswer = { place: CommentAnchor } | { found: true } | { found: false; elsewhere?: boolean } | { ended: "by the page" | "silent" | "seen" };

const clock = { now: () => Date.now(), after(time: number, run: () => void) { const timer = setTimeout(run, time); return () => clearTimeout(timer); } };
/** All that counts of what the script says. */
const words = ["ready", "selected", "cancelled", "located", "places"];
/** How long the page has to lie still before the mark is drawn, how long the person sees it before the comments open, and how long both may take. */
const still = 150, sight = 300, soon = 1500;
/** How long a page may look for a place, and show one. The script gives up and stops showing it by itself after 1.5 seconds. */
const search = 4000;
/** How many messages come at once, and how often the app looks for them. */
const most = 20, often = 100;
/** The page is told neither which artifact nor which version this is. */
const scope = { siteId: "this", versionId: "this", entry: { kind: "main" } } as const;

/**
 * Asks the server's script for comments, which is in every page of an artifact, one question. The page can imitate all that this script says. So a place
 * counts only while the person chooses one and has just tapped, and nothing is heard before the question and after `close`. There is one answer,
 * and after `found` one more when the mark is gone.
 */
export function askPage(question: PageQuestion, { newId, post, tapped, mark, answer }: { newId: () => string; post: (command: PreviewCommentCommand) => void; tapped: () => boolean; /** Draws where the place is, or nothing any more. */ mark: (place?: PreviewPlace) => void; answer: (said: PageAnswer) => void }) {
  const preview = createPreview(clock, newId), { find } = question;
  let asked = false, over = false, there = false, shown = false, chosen: CommentAnchor | undefined, stopWaiting = () => {}, stopLooking = () => {};
  function end(said: PageAnswer) {
    if (over) return;
    over = true;
    answer(said);
  }
  const ignore = preview.subscribe(() => {
    if (over || chosen) return;
    const { ready, unavailable, selecting, selected, filePath, outcome } = preview.getState();
    if (unavailable) return end({ ended: "silent" });
    if (!ready) return;
    if (!asked) {
      asked = true;
      if (!find) return preview.select();
      if ((find.kind === "html" || find.kind === "image") && find.filePath !== filePath) return end({ found: false, elsewhere: true });
      stopWaiting = clock.after(search, () => end(there ? { ended: "seen" } : { found: false }));
      return preview.locate({ threadId: newId(), anchor: find });
    }
    if (find) {
      if (!outcome || there) return;
      if (outcome === "missing") return end({ found: false });
      there = true;
      return answer({ found: true });
    }
    if (selecting) return;
    if (!selected) return end({ ended: "by the page" });
    // Without a tap the person goes on choosing. After one the page still takes the next for a choice, so a second tap opens no link.
    if (canonicalPreviewPath(selected.filePath, true) === selected.filePath && tapped()) chosen = selected;
    preview.select();
    if (!chosen) return;
    preview.locate({ threadId: newId(), anchor: chosen });
    stopWaiting = clock.after(soon, () => end({ place: selected }));
  });
  // It says so again with each step while it scrolls. The app hears that too late to draw a mark that keeps up.
  const unmark = preview.places.subscribe(() => {
    const [place] = preview.places.getState(), found = chosen;
    if (over || !found && !there) return;
    if (!place) return shown ? end({ ended: "seen" }) : undefined;
    mark();
    stopLooking();
    stopLooking = clock.after(still, () => {
      mark(place);
      shown = there;
      if (found) stopLooking = clock.after(sight, () => end({ place: found }));
    });
  });
  const close = preview.open({
    scope, post, canonical: path => canonicalPreviewPath(path, true), inWindow: point => point, pressed() {},
    covered: () => question.covered ?? { top: 0, bottom: 0 },
  });
  preview.load(true);
  return {
    /** What the page said, as the values of its text. Anything but a list means that the page asked is gone. */
    hear(said: unknown) {
      if (!Array.isArray(said)) return end({ ended: "by the page" });
      for (const each of said.slice(0, most)) if (words.includes(each?.event?.type) && JSON.stringify(each).length <= longestWord) preview.receive(each);
    },
    close() {
      over = true;
      ignore();
      unmark();
      stopWaiting();
      stopLooking();
      close();
    },
  };
}

/** So long the page lies still before its pins are there again, and so many of them it is told at most. */
const rest = 250, mostPins = 300;
/** Where the places are, by the app's own names for them, and which part of the page its window shows. */
export interface Places { places: PreviewPlace[]; view: number[] }

/**
 * Tells the server's script where comments are, and hears where that is in the window, until `close` or the page goes on. The page gets the places in its
 * own file with a random id for each. It can imitate all that it says: only those ids count, each once, and `inRoom` checks the numbers.
 */
export function followPlaces({ newId, post, patient = false, show, end }: { newId: () => string; /** Goes on asking a page that does not answer, once a second, and never ends because of that. */ patient?: boolean; post: (command: PreviewCommentCommand) => void; /** Nothing while the page moves. */ show: (now?: Places) => void; /** The page has gone on or never says a word. */ end: () => void }) {
  const preview = createPreview(clock, newId), given = new Map<string, string>();
  let wanted: readonly CommentMarker[] = [], last = "", stopWaiting = () => {};
  function tell() {
    const { ready, filePath, unavailable } = preview.getState();
    if (unavailable) return end();
    if (!ready) return;
    const here = wanted.filter(({ anchor }) => anchor.kind === "pdf" || anchor.filePath === filePath).slice(0, mostPins);
    for (const { threadId } of here) if (!given.has(threadId)) given.set(threadId, newId());
    preview.showMarkers(here.map(({ threadId, anchor }) => ({ threadId: given.get(threadId)!, anchor })), true);
  }
  const ignore = preview.subscribe(tell), close = preview.open({
    scope, post, canonical: path => canonicalPreviewPath(path, true), inWindow: point => point, pressed() {}, covered: () => ({ top: 0, bottom: 0 }),
  });
  preview.load(!patient);
  return {
    tell(all: readonly CommentMarker[]) { wanted = all; tell(); },
    /** What the page said, as `askPage` hears it, with what its window shows before that. */
    hear(said: unknown) {
      if (!Array.isArray(said)) return end();
      const [view, ...events] = said as [unknown, ...{ event?: { type?: string } }[]];
      for (const each of events.slice(0, most)) if (each?.event?.type === "ready" || each?.event?.type === "places") preview.receive(each);
      const names = new Map([...given].map(([ours, theirs]) => [theirs, ours])), all = new Map(preview.places.getState().map(place => [names.get(place.threadId), place]));
      const now = Array.isArray(view) && view.length === 5 && view.every(Number.isFinite) ? { view, places: [...all].flatMap(([threadId, place]) => threadId === undefined ? [] : [{ ...place, threadId }]) } : undefined, text = JSON.stringify(now) ?? "";
      // Before the first places there is nothing to show, and nothing that moves.
      if (text === last || !last && !all.size) return;
      const first = last === "";
      last = text;
      stopWaiting();
      // The page has not moved yet, and the pins come with the controls.
      show(first ? now : undefined);
      stopWaiting = first ? () => {} : clock.after(rest, () => show(now));
    },
    close() {
      ignore();
      stopWaiting();
      preview.showMarkers([], false);
      close();
    },
  };
}

/** Those places in a web view of this size, in its own points: a page can be wider than the phone, and a person can zoom in. What the page puts outside of it is
    left out. `inset`: what the system may keep free above the page, which it does unless the page wants all of the screen. */
export function inRoom({ places, view: [left = 0, top = 0, width = 0, wide = 0, high = 0] }: Places, room: { width: number; height: number }, inset: number): PreviewPlace[] {
  const scale = room.width / width, above = room.height - high * room.width / wide > 1 ? inset : 0;
  return places.map(place => ({ ...place, x: (place.x - left) * scale, y: (place.y - top) * scale + above, width: place.width * scale, height: place.height * scale, edge: (place.edge - left) * scale }))
    .filter(({ x, y, width, height, edge }) => scale > 0 && [x, y, width, height, edge].every(Number.isFinite) && x <= room.width && x + width >= 0 && y <= room.height && y + height >= above);
}

// The server's script speaks only with the window around its page. An artifact that is opened by itself is that window, and has no way to the app: what the script
// says is kept in the page, and the app fetches it. All of this is there only from the question to its answer, or while pins are shown. A page can do with it what it likes.
// While it scrolls it says with each step where the places are, and only the last of that counts.
const begin = `try{(()=>{const own=window.postMessage,said=[];window.reslopeComments={said,end(){window.postMessage=own;delete window.reslopeComments}};window.postMessage=function(message,...rest){if(message?.protocol!=="artifact-comments"||!message.event)return own.call(window,message,...rest);if(message.event.type==="places"&&said.at(-1)?.event.type==="places")said.pop();if(said.length<${most})said.push(message)}})()}catch{}void 0`;
/** A page can also change what makes the text. So its length is seen before it leaves the page, and no page can lie about that. */
const longest = most * longestWord;
const fetching = (first = "") => `(text=>typeof text==="string"&&text.length<=${longest}?text:"[]")(window.reslopeComments?JSON.stringify([${first}...window.reslopeComments.said.splice(0)]):"null")`, fetch = fetching();
/** With the part of the page that its window shows, and the size of the window before any zoom. Without an answer the pins would stay where they are.
    A place counts from where the page has scrolled to. On an iPhone that goes with a person who has zoomed in, in Chrome it does not, and `offsetTop` is the same in both. */
const fetchView = `try{${fetching("((view,page)=>[view.pageLeft-window.scrollX,view.pageTop-window.scrollY,view.width,page.clientWidth,page.clientHeight])(window.visualViewport,document.scrollingElement),")}}catch{"[]"}`;
const finish = `try{window.reslopeComments.end()}catch{}void 0`;
/** The script listens to nobody but the server's page, so this says that it comes from there. */
const saying = (command: PreviewCommentCommand) => `try{window.dispatchEvent(new MessageEvent("message",{source:window,origin:window.location.origin,data:${JSON.stringify(command)}}))}catch{}void 0`;

/** The way to a page that is opened by itself. `run` gives what its script comes to, if that is a text, to whoever hears the page. `views`: for `followPlaces`. */
export function wayToPage(run: (script: string) => void, views = false) {
  run(begin);
  const timer = setInterval(() => run(views ? fetchView : fetch), often);
  return { post: (command: PreviewCommentCommand) => run(saying(command)), close() { clearInterval(timer); run(finish); } };
}

/** Around a point of a picture or of a PDF's page, which has no size of its own. */
const ring = 28;
export interface MarkLook { line: string; fill: string; corner: number }
/** Draws over the page where a place is, as the web does, or nothing any more. A page that publishes itself leaves it out. For the window of the web view.
    `framed`: that is the app's own page around an artifact with shared data, which can begin below the clock. */
export function marking({ line, fill, corner }: MarkLook, place?: PreviewPlace, framed = false) {
  if (!place) return `try{document.getElementById("reslope-mark")?.remove()}catch{}void 0`;
  const { x, y, width, height } = place, point = !width && !height;
  const look = point ? `left:${x - ring / 2}px;top:${y - ring / 2}px;width:${ring}px;height:${ring}px;border:2px solid ${line};border-radius:50%` : `left:${x}px;top:${y}px;width:${width}px;height:${height}px;border-bottom:2px solid ${line};border-radius:${corner}px ${corner}px 0 0`;
  return `try{document.getElementById("reslope-mark")?.remove();const mark=document.createElement("div");mark.id="reslope-mark";mark.dataset.artifactCommentOverlay="true";mark.dataset.artifactBootstrap="";mark.style.cssText="all:revert;position:fixed;box-sizing:border-box;pointer-events:none;z-index:2147483646;background:${fill};${look}";${framed ? "mark.style.marginTop=document.body.style.paddingTop;" : ""}document.documentElement.append(mark)}catch{}void 0`;
}

/** What `fetch` came to. Android gives a text as it is written in a script. */
export function readPage(text: string): unknown {
  if (text.length > longest) return [];
  try {
    const said: unknown = JSON.parse(text);
    return typeof said === "string" ? JSON.parse(said) : said;
  } catch { return []; }
}
