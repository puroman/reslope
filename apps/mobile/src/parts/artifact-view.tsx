import { inspectPin, position, watchEdits, type CheckPin, type Offset } from "@/pin-handoff";
import { readAddress } from "@reslope/connections/check";
import type { CommentComposerTarget, PreviewCommentCommand, PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { savedFile } from "@reslope/contracts/package-contract";
import { keepsPlace } from "@reslope/contracts/page-place";
import { getRandomValues, randomUUID } from "expo-crypto";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Text, View, type GestureResponderEvent } from "react-native";
import { WebView, type WebViewProps } from "react-native-webview";
import type { Send } from "@/answer";
import { openBridge, pageAround, type Saving } from "@/artifact-bridge";
import type { OpenCopy } from "@/copy";
import { t } from "@/i18n";
import type { CommentMarker } from "@reslope/ui/comments/core/preview";
import { askPage, followPlaces, marking, readPage, wayToPage, type PageAnswer, type PageQuestion, type Places } from "@/page-comments";
import { corner, fixedColor } from "@/theme";
import { allowsHttp } from "@/settings";
import { fetchOffer, offered, watchOffers } from "@/page-files";
import { fileIn, isPreview, web } from "@/web-address";
import { Button } from "./button";
import { Icon } from "./icon";
import { useScreenReader } from "./screen-reader";

/** An artifact on its server. */
interface Online {
  /** The server's address for the preview, `/api/preview/…`. The page can move only within its folder. A renewed one for the
      same `page` loads nothing: the page stays as it is, and only the new folder counts from then on. */
  address: string;
  /** Which page it is, such as the id of the version. Another one gets a new view. */
  page: string;
  /** The file that a new view begins with, in place of the first page. */
  file?: string;
  /** For an artifact that uses shared data. `page` is then the id of its version. */
  shared?: Shared;
  /** A person tapped something and a page of an uploaded folder offers one of its files. The page chose the path, which is only a name that such a
      file can have. Ask the person before anything is loaded. */
  onFile?: (path: string) => void;
  /** What the app asks the page about its comments. Another object is another question. Without one, and without `pins` and `onFile`, the app puts nothing
      into the page and does not hear it. */
  ask?: PageQuestion;
  /** Said once for each question, and once more after a place was found. */
  onAnswer?: (answer: PageAnswer) => void;
  /** Where comments are, for pins over the page. Only while there are some and no question does the app follow them. The page never gets these ids. */
  pins?: readonly CommentMarker[];
  /** Where they are in the web view, or nothing while the page moves and once they are not followed any more. */
  onPins?: (now?: Places) => void;
  /** A person tapped something and the page asks for a new comment, about a place in one of the artifact's files or about all of that file. The
      page chose both. Says whether the comments opened. Only for `shared`. */
  onCompose?: (file: string, target?: CommentComposerTarget) => boolean;
  /** A person tapped something and the page asks to save a file, whose name and size it chose. Ask the person, and give a place for the bytes if
      they agree. The signal says that nobody waits for the answer any more. Only for `shared`. */
  onSave?: (name: string, size: number, signal: AbortSignal) => Promise<Saving | undefined>;
  /** The page has tried to publish its next version, for which it needs no tap. Whatever it heard, there may be a newer one than `page` now.
      Only for `shared`. */
  onPublish?: () => void;
}
/** A copy that the phone keeps. It opens without a network and has no way to the app, whatever its original uses. */
interface Kept {
  copy: OpenCopy;
}

interface Told {
  /** A person tapped a link that leads elsewhere, always http or https and never to a preview of this server. The page chose the
      address, so open it where the person sees its host. */
  onLink: (address: string) => void;
  /** The page did not come: `missing` if the server has none at this address, `unreachable` without an answer, or `problem`. The
      view is empty from then on, until it gets another address or is drawn anew. */
  onFail: (why: "missing" | "unreachable" | "problem") => void;
  /** The page can be seen. Said for every new web view, so also when a stopped page is opened again. */
  onShow?: (restore: (offset: Offset) => void) => void;
  checkPinRef?: CheckPin;
  /** What the page has at its edges now, as #rrggbb, for what lies around it. */
  onEdges?: (edges: Edges) => void;
  /** The system ended the page. The view says so itself and offers to open it again. */
  onStop?: () => void;
}

type Props = Told & (Online | Kept);

/** `left` and `right` are empty while the page fills the width of the screen. */
export interface Edges { top: string; bottom: string; left?: string; right?: string }

/** What the app fixes for all that the artifact asks its server, and with what it asks. */
interface Shared {
  baseUrl: string;
  slug: string;
  /** From the answer that gave the address. */
  binding: string;
  send: Send;
  /** This web view cannot tell the app's own page from the artifact in it, so nothing was loaded. */
  onUnable: () => void;
}

/**
 * What the library is told, the same for every page and out of a caller's reach. What it has no property for is closed
 * by `patches/react-native-webview@….patch`: messages from the page, leaving the address, files, downloads, and dialogs without a name.
 */
const locked: WebViewProps = {
  // Nothing is kept, and nothing of the app's or another page's is there to read.
  incognito: true,
  cacheEnabled: false,
  domStorageEnabled: false,
  saveFormDataDisabled: true,
  sharedCookiesEnabled: false,
  thirdPartyCookiesEnabled: false,
  allowFileAccess: false,
  allowFileAccessFromFileURLs: false,
  allowUniversalAccessFromFileURLs: false,
  // A video stays in its place in the page, and does not float over the app or the home screen.
  allowsInlineMediaPlayback: true,
  allowsPictureInPictureMediaPlayback: false,
  // Nothing of the phone.
  allowsProtectedMedia: false,
  enableApplePay: false,
  geolocationEnabled: false,
  mediaCapturePermissionGrantType: "deny",
  paymentRequestEnabled: false,
  // No other window. On Android a link that asks for one then comes to `onLink` like any other.
  javaScriptCanOpenWindowsAutomatically: false,
  setSupportMultipleWindows: false,
  allowsBackForwardNavigationGestures: false,
  allowsLinkPreview: false,
  autoManageStatusBarEnabled: false,
  mixedContentMode: "never",
  webviewDebuggingEnabled: false,
  // With a shorter list the library itself opens every other address outside the app.
  originWhitelist: ["*"],
  // In place of the library's own page in English.
  renderError: () => <View />,
};

/** The app's one script in every page and frame of an iPhone, always the same text. Only there does the patch give it a world of its own, so Android gets none:
    its pages have the text from the server. */
const placed = (): WebViewProps => Platform.OS === "ios" ? { injectedJavaScriptBeforeContentLoaded: keepsPlace, injectedJavaScriptBeforeContentLoadedForMainFrameOnly: false } : {};

/** An iPhone does not tell a tap on a link from a click by a script, so a link counts only this soon after a touch
    that ended where it began. A page learns of a touch at its start, when the person may only want to scroll. */
const TAP = { within: 1000, points: 10 };

/** The page's host first asks the server whether the artifact may do such a thing, which takes a moment on a slow network. */
const ASKED = 5000;

/** What the first answer may take, in milliseconds. */
const SLOW = 20_000;

/** How long the status of an answer counts for what the frame loads next, in milliseconds. */
const RECENT = 5000;

/** Without a status there was no answer. */
const failureOf = (status: number) => !status ? "unreachable" : status === 404 || status === 410 ? "missing" : "problem";

/** Shows a page that nobody vouches for. It reaches no message to the app, no account, no file and no other address. One that uses shared data
    is in a frame of the app's own page, which answers it. */
export function ArtifactView({ onLink, onFail, onShow, checkPinRef, onEdges, onStop, ...what }: Props) {
  const copy = "copy" in what ? what.copy : undefined, { address = "", page = "", file, shared, onFile, ask, onAnswer, pins, onPins, onCompose, onSave, onPublish } = "copy" in what ? {} as Partial<Online> : what;
  const uri = copy ? copy.path : preview(address), key = uri && (copy?.folder ?? [new URL(uri).origin, page, shared?.binding].join(" "));
  const [stopped, setStopped] = useState<string>();
  const [failed, setFailed] = useState<string>();
  if (!uri || stopped === key) return <Stopped onOpen={() => setStopped(undefined)} />;
  // Two copies can begin at the same path. A page of a server may come from its next address.
  const place = copy?.folder ?? uri;
  // The system's own page for this would show the address.
  if (failed === place) return <View className="flex-1" />;
  const given: Given = {
    uri, start: file === undefined ? uri : fileIn(uri, file) + (picture.test(file) ? "?__artifact_image=1" : ""), onLink, onShow, checkPinRef, onEdges,
    onFail: why => { setFailed(place); onFail(why); },
    onStop: () => {
      setStopped(key);
      AccessibilityInfo.announceForAccessibilityWithOptions(t("This page stopped"), { queue: true });
      onStop?.();
    },
  };
  if (copy) return <Copied key={key} {...given} copy={copy} />;
  // Another page never gets the web view of the one before it.
  return shared ? <Framed key={key} {...given} version={page} shared={shared} onFile={onFile} ask={ask} onAnswer={onAnswer} pins={pins} onPins={onPins} onCompose={onCompose} onSave={onSave} onPublish={onPublish} /> : <Page key={key} {...given} onFile={onFile} ask={ask} onAnswer={onAnswer} pins={pins} onPins={onPins} />;
}

type Given = Pick<Told, "checkPinRef" | "onLink" | "onFail" | "onShow" | "onEdges"> & { uri: string; /** What loads first. It lies in the folder of `uri`. */ start: string; onStop: () => void };

/** Hears of each touch as the page does, and knows whether a person has just tapped. One tap counts once. */
function useTap() {
  const touch = useRef({ inPlace: false, x: 0, y: 0, ended: -Infinity });
  return {
    touches: {
      onTouchStart({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) { touch.current = { inPlace: true, x: pageX, y: pageY, ended: -Infinity }; },
      onTouchMove({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) {
        if (Math.hypot(pageX - touch.current.x, pageY - touch.current.y) > TAP.points) touch.current.inPlace = false;
      },
      onTouchEnd() {
        if (touch.current.inPlace) touch.current.ended = Date.now();
        return touch.current.inPlace;
      },
      onTouchCancel() { touch.current.inPlace = false; },
    },
    tapped(within = TAP.within) {
      if (Date.now() - touch.current.ended >= within) return false;
      touch.current.ended = -Infinity;
      return true;
    },
  };
}

/** Asks the page while there is a question. `run` runs a script in the window of the web view. `open` gives the way to an artifact that is in a frame there. What this returns hears the page. */
function useQuestion({ ask, onAnswer }: Pick<Online, "ask" | "onAnswer">, tapped: () => boolean, run: (script: string) => void, open?: (follow: boolean) => ReturnType<typeof wayToPage>) {
  const asked = useRef<ReturnType<typeof askPage>>(undefined), reader = useScreenReader();
  const inject = useEffectEvent(run), way = useEffectEvent(() => open?.(false) ?? wayToPage(script => inject(script))), draw = useEffectEvent((place?: PreviewPlace) => run(marking({ line: fixedColor("mark"), fill: `${fixedColor("brand")}40`, corner: corner("sm") }, place, !!open))), /** VoiceOver and TalkBack press what they are at without a touch. */ just = useEffectEvent(() => reader || tapped()), answer = useEffectEvent((said: PageAnswer) => onAnswer?.(said));
  useEffect(() => {
    if (!ask) return;
    const { post, close } = way(), stop = () => {
      if (!asked.current) return;
      asked.current = undefined;
      end();
      draw();
      close();
    };
    const { close: end } = asked.current = askPage(ask, { newId: randomUUID, post, tapped: () => just(), mark: place => draw(place), answer(said) { if (!("found" in said && said.found)) stop(); answer(said); } });
    return stop;
  }, [ask]);
  return (said: unknown) => asked.current?.hear(said);
}

/** So long the app waits before it follows the next page of an artifact in a frame. One that says all the time that it begins costs no more than that. */
const PAUSE = 300;

/** Follows the places of the pins, anew with each page that has `loaded`. Of an artifact in a frame, to which `open` gives the way, the app hears that the last page has gone.
    Not beside a question: both would be the one that the page answers. */
function usePins({ ask, pins, onPins }: Pick<Online, "ask" | "pins" | "onPins">, loaded: number, run: (script: string) => void, open?: (follow: boolean) => ReturnType<typeof wayToPage>) {
  const followed = useRef<ReturnType<typeof followPlaces>>(undefined), on = pins !== undefined && !ask, framed = open !== undefined, [next, setNext] = useState(0);
  const inject = useEffectEvent(run), way = useEffectEvent(() => open?.(true) ?? wayToPage(script => inject(script), true)), show = useEffectEvent((now?: Places) => onPins?.(now));
  useEffect(() => {
    if (!on) return;
    let later: ReturnType<typeof setTimeout> | undefined;
    const { post, close } = way(), stop = () => {
      if (!followed.current) return;
      followed.current = undefined;
      follows.close();
      close();
      show();
    };
    const follows = followed.current = followPlaces({ newId: randomUUID, post, patient: framed, show: now => show(now), end() {
      stop();
      if (framed) later = setTimeout(() => setNext(count => count + 1), PAUSE);
    } });
    return () => { clearTimeout(later); stop(); };
  }, [on, loaded, framed, next]);
  useEffect(() => { if (pins) followed.current?.tell(pins); }, [on, loaded, next, pins]);
  return (said: unknown) => followed.current?.hear(said);
}

/** Looks for a file that a page of a folder offers after a tap, as `src/page-files.ts` says. VoiceOver and TalkBack press without a touch, so with one of them it looks
    all the time. `folders`: those that the page may still have. */
function useOffers({ onFile }: Pick<Online, "onFile">, loaded: number, folders: string[], run: (script: string) => void) {
  const able = useRef(false), looking = useRef<ReturnType<typeof setInterval>>(undefined), reader = useScreenReader(), on = onFile !== undefined;
  const inject = useEffectEvent(run), look = useEffectEvent(() => { if (able.current) run(fetchOffer); });
  useEffect(() => {
    able.current = false;
    if (on && loaded) inject(watchOffers);
    return () => clearInterval(looking.current);
  }, [on, loaded]);
  useEffect(() => {
    if (!on || !reader) return;
    const timer = setInterval(look, 500);
    return () => clearInterval(timer);
  }, [on, reader]);
  return {
    onTap() {
      clearInterval(looking.current);
      if (!on || !able.current || reader) return;
      const until = Date.now() + TAP.within;
      looking.current = setInterval(() => { if (Date.now() < until) run(fetchOffer); else clearInterval(looking.current); }, 100);
    },
    /** Whether this was for here. */
    hear(said: unknown, tapped: () => boolean) {
      const what = on ? offered(said, folders) : undefined;
      if (what === true) able.current = true;
      else if (what !== undefined && (reader || tapped())) onFile?.(what);
      return what !== undefined;
    },
  };
}

const random = () => Array.from(getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");

function restorePin(offset: Offset, framed: boolean) {
  const target = framed ? 'document.querySelector("iframe").contentWindow' : 'window';
  return `${target}.postMessage({reslopePin:${JSON.stringify(offset)}},"*");void 0`;
}

/** Under a name that no server can have and that is new each time. So nothing of this copy is there for another one, and the page's own rule `'self'`
    means this copy alone. With the patch the phone answers for everything under such a name. */
function Copied({ copy, uri: path, start: _, ...given }: Given & { copy: OpenCopy }) {
  const [uri] = useState(() => (Platform.OS === "ios" ? `reslope-copy://${random()}` : `https://${random()}.invalid`) + path);
  return <Page {...given} uri={uri} start={uri} copy={copy} />;
}

function Page({ uri, start, copy, checkPinRef, onFile, ask, onAnswer, pins, onPins, onLink, onFail, onShow, onEdges, onStop }: Given & Pick<Online, "onFile" | "ask" | "onAnswer" | "pins" | "onPins"> & { copy?: OpenCopy }) {
  const view = useRef<WebView<object>>(null), { touches, tapped } = useTap();
  const [answered, setAnswered] = useState(false), [first] = useState({ uri, start });
  // Until the server has answered, the first address is on its way. The library would refuse it under the folder of another.
  const address = answered ? uri : first.start, folder = folderOf(answered ? uri : first.uri);
  /** The newest folder first, then those that the page may still have. */
  const [folders, setFolders] = useState([folder]);
  if (folders[0] !== folder) setFolders([folder, ...folders]);
  /** The only script of the app in a page that is asked nothing and offers nothing: its links and files go on under the new address. It gives no answer. */
  const renew = useCallback(() => {
    const [now, ...before] = folders;
    if (before.length) view.current?.injectJavaScript(`try{const base=document.querySelector("base");base.href=${JSON.stringify(before)}.reduce((all,each)=>all.replace(each,()=>${JSON.stringify(now)}),base.href)}catch{}void 0`);
  }, [folders]);
  useEffect(renew, [renew]);

  const inject = (script: string) => view.current?.injectJavaScript(script), hear = useQuestion({ ask, onAnswer }, tapped, inject);
  const [loaded, setLoaded] = useState(0), hearPins = usePins({ ask, pins, onPins }, loaded, inject), offers = useOffers({ onFile }, loaded, folders, inject);
  /** Only the first word counts: more can follow before the view is gone. */
  const told = useRef(false);
  const fail: Told["onFail"] = why => {
    if (told.current) return;
    told.current = true;
    onFail(why);
  };
  const pending = useRef<((text: string) => void) | undefined>(undefined);
  useEffect(() => {
    if (!checkPinRef) return;
    let timer: ReturnType<typeof setTimeout>;
    checkPinRef.current = done => {
      pending.current = text => {
        clearTimeout(timer);
        pending.current = undefined;
        done(position(text));
      };
      timer = setTimeout(() => pending.current?.(""), 750);
      view.current?.injectJavaScript(inspectPin);
    };
    return () => { clearTimeout(timer); pending.current = undefined; checkPinRef.current = undefined; };
  }, [checkPinRef]);
  const seen = useRef(false);
  const show = () => {
    if (!told.current && !seen.current) {
      if (checkPinRef) inject(watchEdits);
      onShow?.(offset => inject(restorePin(offset, false)));
    }
    seen.current = true;
  };
  const late = useEffectEvent(() => fail("unreachable"));
  useEffect(() => {
    if (answered) return;
    const timer = setTimeout(late, SLOW);
    return () => clearTimeout(timer);
  }, [answered]);

  const begun = useRef(false);
  // The patch adds these, so the library's types do not know them.
  const added = {
    dialogTitle: t("Message from this artifact"),
    ...copy && { keptCopy: copy.kept },
    // Comes from a look at the screen as soon as something of the page is on it, first without colors on Android.
    onPageEdges: ({ nativeEvent: { top, bottom, left, right } }: { nativeEvent: Edges }) => {
      show();
      if (top) onEdges?.({ top, bottom, left, right });
    },
  };
  return (
    <View className="flex-1 overflow-hidden" {...touches} onTouchEnd={() => { if (touches.onTouchEnd()) offers.onTap(); }}>
      <WebView
        {...locked}
        {...placed()}
        {...added}
        ref={view}
        // With the patch, a new address here loads nothing. The page is then kept to the folder of that one.
        source={{ uri: address }}
        onOpenWindow={({ nativeEvent }) => {
          const link = web(nativeEvent.targetUrl);
          if (link && !isPreview(link, copy?.server ?? uri) && !/\.invalid\.?$/.test(link.hostname) && tapped()) onLink(link.href);
        }}
        // The page cannot send anything. With the patch this is what a script of the app came to, if that is a text.
        onMessage={copy ? checkPinRef ? ({ nativeEvent }) => pending.current?.(nativeEvent.data) : undefined : ({ nativeEvent: { data } }) => { const said = readPage(data); if (offers.hear(said, tapped)) return; hear(said); hearPins(said); }}
        // Both systems start at a tenth and go on with the first bytes of the answer.
        onLoadProgress={({ nativeEvent: { progress } }) => {
          if (progress > 0.15) setAnswered(true);
          // Android is through without having begun if nothing came of the address, such as a download.
          if (Platform.OS === "android" && progress === 1 && !begun.current) fail("problem");
        }}
        onLoad={() => {
          // A page that was on its way during the renewal still has the old address.
          renew();
          setLoaded(count => count + 1);
          // One with nothing in it to see.
          show();
        }}
        // Only Android says this, as soon as it has a page.
        onLoadStart={() => { begun.current = true; }}
        // An iPhone gives up a page that is a download and says only this. With the patch it does not tell of any other download.
        onFileDownload={() => fail("problem")}
        // Both tell of the page itself, never of a picture or a script in it.
        onError={() => fail("unreachable")}
        onHttpError={({ nativeEvent: { statusCode } }) => fail(failureOf(statusCode))}
        onContentProcessDidTerminate={onStop}
        onRenderProcessGone={onStop}
      />
    </View>
  );
}

/**
 * Shows the app's own page with the artifact in its frame, and answers it. That page comes as text, once. With the patch only its main frame
 * can send the app messages, and what it says is checked in `src/artifact-bridge.ts`. All that the system tells of the web view is about this
 * page and not about the artifact.
 */
function Framed({ uri, start, version, shared, onFile, ask, onAnswer, pins, onPins, onLink, onCompose, onSave, onPublish, onFail, onShow, onEdges, onStop }: Given & Pick<Online, "onFile" | "ask" | "onAnswer" | "pins" | "onPins" | "onCompose" | "onSave" | "onPublish"> & { version: string; shared: Shared }) {
  const view = useRef<WebView<object>>(null), bridge = useRef<ReturnType<typeof openBridge>>(undefined), { touches, tapped } = useTap();
  const { baseUrl, slug, binding, onUnable } = shared;
  // One object for as long as this lasts, as the text is long.
  const [source] = useState(() => ({ html: pageAround(baseUrl), baseUrl: `${new URL(baseUrl).origin}/` })), [first] = useState({ uri, start });
  const loaded = useRef(false), shown = useRef(false), edges = useRef<Edges>(undefined);

  const send = useEffectEvent<Send>((...request) => shared.send(...request));
  const link = useEffectEvent((address: string) => { if (tapped()) onLink(address); });
  const compose = useEffectEvent((file: string, target?: CommentComposerTarget) => tapped(ASKED) && onCompose?.(file, target) === true);
  const save = useEffectEvent(async (...asked: Parameters<NonNullable<Online["onSave"]>>) => tapped(ASKED) ? onSave?.(...asked) : undefined);
  const reader = useScreenReader(), offer = useEffectEvent((path: string) => { if (savedFile(path) !== null && (reader || tapped())) onFile?.(path); });
  const inject = (script: string) => view.current?.injectJavaScript(script), wayIn = (follow: boolean) => ({ post: (command: PreviewCommentCommand) => bridge.current?.comments(command, follow), close: () => bridge.current?.comments(null) });
  const hear = useQuestion({ ask, onAnswer }, tapped, inject, wayIn), hearPins = usePins({ ask, pins, onPins }, 0, inject, wayIn);
  const heard = useEffectEvent((said: unknown) => { hear(said); hearPins(said); }), published = useEffectEvent(() => onPublish?.());
  const show = useEffectEvent(() => {
    shown.current = true;
    onShow?.(offset => inject(restorePin(offset, true)));
    if (edges.current) onEdges?.(edges.current);
  });
  /** Only the first word counts, as for every page. */
  const told = useRef(false);
  const fail = useEffectEvent<Told["onFail"]>(why => {
    if (told.current) return;
    told.current = true;
    onFail(why);
  });
  const answer = useRef({ status: 0, at: -Infinity });
  const empty = useEffectEvent((left: boolean) => {
    // An iPhone leaves the artifact where it is.
    if (left && Platform.OS === "android") fail("missing");
    // The system tells of no answer to a plain file, so that stays.
    else if (!left && Date.now() - answer.current.at < RECENT) fail(failureOf(answer.current.status));
  });
  useEffect(() => {
    const opened = bridge.current = openBridge({
      baseUrl, slug, address: { url: first.start, versionId: version, binding }, nonce: random(),
      send: (...request) => send(...request), run: script => view.current?.injectJavaScript(script), onLink: address => link(address), onCompose: (file, target) => compose(file, target), onComments: said => heard(said), onSave: (...asked) => save(...asked), onFile: path => offer(path), onPublish: () => published(), onShow: () => show(),
      // Only a new address tells whether the artifact is there.
      onLate: () => fail("missing"), onEmpty: left => empty(left),
    });
    return () => opened.close();
  }, [baseUrl, slug, version, binding, first]);

  /** The artifact goes on under the new address, and nothing loads again. */
  const renew = useCallback(() => { if (loaded.current && uri !== first.uri) bridge.current?.renew({ url: uri, versionId: version, binding }); }, [uri, first, version, binding]);
  useEffect(renew, [renew]);

  const added = {
    dialogTitle: t("Message from this artifact"),
    onPageEdges: ({ nativeEvent: { top, bottom, left, right } }: { nativeEvent: Edges }) => {
      if (!top) return;
      edges.current = { top, bottom, left, right };
      // Before that it is the color of the app's empty page.
      if (shown.current) onEdges?.(edges.current);
    },
  };
  return (
    <View className="flex-1 overflow-hidden" {...touches}>
      <WebView
        {...locked}
        {...placed()}
        {...added}
        ref={view}
        source={source}
        onMessage={({ nativeEvent: { data } }) => bridge.current?.hear(data)}
        onLoad={() => {
          loaded.current = true;
          bridge.current?.start();
          renew();
        }}
        // The page needs no network, so with the patch only Android says this, for a web view that is too old.
        onError={onUnable}
        // With the patch, about pages in a frame. It can be one of the artifact's own, so this alone says nothing.
        onHttpError={({ nativeEvent: { statusCode } }) => { answer.current = { status: statusCode, at: Date.now() }; }}
        // Without this an iPhone would show a download in the frame.
        onFileDownload={() => {}}
        onContentProcessDidTerminate={onStop}
        onRenderProcessGone={onStop}
      />
    </View>
  );
}

/** Such a file comes in a page of the server, which can be asked about comments. */
const picture = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

const folderOf = (address: string) => new URL(".", address).href;

/** The address as the system will write it, if the app may load it. The web view asks for it by itself, so the rule
    about http from `src/request.ts` has to be kept here too. */
function preview(address: string) {
  const url = web(address);
  // The page is kept to the folder of its address, so that has to be its own.
  return url && /\/api\/preview\/[^/]+\//.test(url.pathname) && !("problem" in readAddress(url.origin, allowsHttp())) ? url.href : undefined;
}

function Stopped({ onOpen }: { onOpen: () => void }) {
  return (
    <View className="flex-1 items-center justify-center bg-background px-7 pt-6 pb-14">
      <View className="size-13 items-center justify-center rounded-field bg-bg-active"><Icon name="stopped" /></View>
      <Text accessibilityRole="header" className="mt-4 text-center text-xl/6.75 font-semibold text-foreground">{t("This page stopped")}</Text>
      <Text className="mt-2.5 text-center text-base text-text-secondary">{t("Your phone closed it, usually to free memory. What you typed in it may be lost.")}</Text>
      <View className="mt-6 self-stretch"><Button label={t("Open again")} onPress={onOpen} /></View>
    </View>
  );
}
