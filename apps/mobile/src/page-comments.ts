import { COMMENT_LIMITS, type CommentAnchor, type PreviewCommentCommand, type PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { createPreview, type CommentMarker } from "@reslope/ui/comments/core/preview";
import { randomUUID } from "expo-crypto";

/** What the app can ask the page of an artifact: to let the person choose a place, or to go to the one of a comment. `covered`: so much of it
    lies under the controls and the comments then. */
export type PageQuestion = ({ op: "choose" } | { op: "find"; marker: CommentMarker }) & { covered?: { top: number; bottom: number } };
/** `ended`: the page has gone on or stopped the choice, or never said a word. */
export type PageAnswer = { place: CommentAnchor } | { found: boolean } | { ended: "by the page" | "silent" };

const clock = { now: () => Date.now(), after(time: number, run: () => void) { const timer = setTimeout(run, time); return () => clearTimeout(timer); } };
/** All that counts of what the script says. */
const words = ["ready", "selected", "cancelled", "located", "places"];
/** More than a place can have, also if each of its characters is written with six. */
const longest = 6 * (COMMENT_LIMITS.quote + COMMENT_LIMITS.selector + 2048) + 1024;
/** How long the page may look for the place of a comment. It says so itself after 1.5 seconds. */
const search = 4000;
/** How long the page has to lie still before the mark is drawn, how long the person sees it before the comments open, and how long both may take. */
const still = 150, sight = 300, soon = 1500;
/** How many messages come at once, and how often the app looks for them. */
const most = 20, often = 100;
/** The page is told neither which artifact nor which version this is. */
const scope = { siteId: "this", versionId: "this", entry: { kind: "main" } } as const;

/**
 * Asks the server's script for comments, which is in every page of an artifact, one question. The page can imitate all that this script says. So a place
 * counts only while the person chooses one and has just tapped, and nothing is heard before the question and after `close`. There is one answer. The mark goes while the page scrolls.
 */
export function askPage(question: PageQuestion, { post, tapped, mark, answer }: { post: (command: PreviewCommentCommand) => void; tapped: () => boolean; /** Draws where the place is, or nothing any more. */ mark: (place?: PreviewPlace) => void; answer: (said: PageAnswer) => void }) {
  const preview = createPreview(clock, randomUUID);
  let asked = false, over = false, chosen: CommentAnchor | undefined, stopWaiting = () => {}, stopLooking = () => {};
  function end(said: PageAnswer) {
    if (over) return;
    over = true;
    answer(said);
  }
  const ignore = preview.subscribe(() => {
    if (over || chosen) return;
    const { ready, unavailable, selecting, selected, outcome } = preview.getState();
    if (unavailable) return end({ ended: "silent" });
    if (!ready) return;
    if (!asked) {
      asked = true;
      if (question.op === "choose") return preview.select();
      stopWaiting = clock.after(search, () => end({ found: false }));
      return preview.locate(question.marker);
    }
    if (question.op === "find") { if (outcome) end({ found: outcome !== "missing" }); }
    else if (selecting) return;
    else if (!selected) end({ ended: "by the page" });
    else {
      // Without a tap the person goes on choosing. After one the page still takes the next for a choice, so a second tap opens no link.
      if (canonicalPreviewPath(selected.filePath, true) === selected.filePath && tapped()) chosen = selected;
      preview.select();
      if (!chosen) return;
      preview.locate({ threadId: randomUUID(), anchor: chosen });
      stopWaiting = clock.after(soon, () => end({ place: selected }));
    }
  });
  // It says so again with each step while it scrolls. The app hears that too late to draw a mark that keeps up.
  const unmark = preview.places.subscribe(() => {
    const [place] = preview.places.getState();
    if (!place) return;
    mark();
    stopLooking();
    stopLooking = clock.after(still, () => {
      mark(place);
      const found = chosen;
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
      for (const each of said.slice(0, most)) if (words.includes(each?.event?.type) && JSON.stringify(each).length <= longest) preview.receive(each);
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

// The server's script speaks only with the window around its page. An artifact that is opened by itself is that window, and has no way to the app: what the script
// says is kept in the page, and the app fetches it. All of this is there only from the question to its answer. A page can do with it what it likes.
const begin = `try{(()=>{const own=window.postMessage,said=[];window.reslopeComments={said,end(){window.postMessage=own;delete window.reslopeComments}};window.postMessage=function(message,...rest){if(message?.protocol!=="artifact-comments"||!message.event)return own.call(window,message,...rest);if(said.length<${most})said.push(message)}})()}catch{}void 0`;
const fetch = `window.reslopeComments?JSON.stringify(window.reslopeComments.said.splice(0)):"null"`;
const finish = `try{window.reslopeComments.end()}catch{}void 0`;
/** The script listens to nobody but the server's page, so this says that it comes from there. */
const saying = (command: PreviewCommentCommand) => `try{window.dispatchEvent(new MessageEvent("message",{source:window,origin:window.location.origin,data:${JSON.stringify(command)}}))}catch{}void 0`;

/** The way to a page that is opened by itself. `run` gives what its script comes to, if that is a text, to whoever hears the page. */
export function wayToPage(run: (script: string) => void) {
  run(begin);
  const timer = setInterval(() => run(fetch), often);
  return { post: (command: PreviewCommentCommand) => run(saying(command)), close() { clearInterval(timer); run(finish); } };
}

/** Around a point of a picture or of a PDF's page, which has no size of its own. */
const ring = 28;
/** Draws over the page where a place is, as the web does, or nothing any more. A page that publishes itself leaves it out. For the window of the web view: around an artifact with shared data that is the app's own. */
export function marking(place?: PreviewPlace) {
  if (!place) return `try{document.getElementById("reslope-mark")?.remove()}catch{}void 0`;
  const { x, y, width, height } = place, point = !width && !height;
  const look = point ? `left:${x - ring / 2}px;top:${y - ring / 2}px;width:${ring}px;height:${ring}px;border:2px solid #23988f;border-radius:50%` : `left:${x}px;top:${y}px;width:${width}px;height:${height}px;border-bottom:2px solid #23988f;border-radius:4px 4px 0 0`;
  return `try{document.getElementById("reslope-mark")?.remove();const mark=document.createElement("div");mark.id="reslope-mark";mark.dataset.artifactCommentOverlay="true";mark.dataset.artifactBootstrap="";mark.style.cssText="all:revert;position:fixed;box-sizing:border-box;pointer-events:none;z-index:2147483646;background:#76ded340;${look}";document.documentElement.append(mark)}catch{}void 0`;
}

/** What `fetch` came to. Android gives a text as it is written in a script. */
export function readPage(text: string): unknown {
  if (text.length > most * longest) return [];
  try {
    const said: unknown = JSON.parse(text);
    return typeof said === "string" ? JSON.parse(said) : said;
  } catch { return []; }
}
