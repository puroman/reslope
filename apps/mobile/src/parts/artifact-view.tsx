import { readAddress } from "@reslope/connections/check";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Text, View, type GestureResponderEvent } from "react-native";
import { WebView, type WebViewProps } from "react-native-webview";
import { t } from "@/i18n";
import { allowsHttp } from "@/settings";
import { Button } from "./button";
import { Icon } from "./icon";

interface Props {
  /** The server's address for the preview, `/api/preview/…`. The page can move only within its folder. A renewed one for the
      same `page` loads nothing: the page stays as it is, and only the new folder counts from then on. */
  address: string;
  /** Which page it is, such as the id of the version. Another one gets a new view. */
  page: string;
  /** A person tapped a link that leads elsewhere, always http or https and never to a preview of this server. The page chose the
      address, so open it where the person sees its host. */
  onLink: (address: string) => void;
  /** The page did not come: `missing` if the server has none at this address, `unreachable` without an answer, or `problem`. The
      view is empty from then on, until it gets another address or is drawn anew. */
  onFail: (why: "missing" | "unreachable" | "problem") => void;
  /** The page can be seen. Said for every new web view, so also when a stopped page is opened again. */
  onShow?: () => void;
  /** What the page has at its upper and lower edge now, as #rrggbb, for what lies around it. */
  onEdges?: (edges: Edges) => void;
  /** The system ended the page. The view says so itself and offers to open it again. */
  onStop?: () => void;
}

export interface Edges { top: string; bottom: string }

/**
 * What the library is told, the same for every page and out of a caller's reach. What it has no property for is closed
 * by `patches/react-native-webview@….patch`: messages, leaving the address, files, downloads, and dialogs without a name.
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

/** An iPhone does not tell a tap on a link from a click by a script, so a link counts only this soon after a touch
    that ended where it began. A page learns of a touch at its start, when the person may only want to scroll. */
const TAP = { within: 1000, points: 10 };

/** What the first answer may take, in milliseconds. */
const SLOW = 20_000;

/** Shows a page that nobody vouches for. It reaches no message to the app, no account, no file and no other address. */
export function ArtifactView({ address, page, onLink, onFail, onShow, onEdges, onStop }: Props) {
  const uri = preview(address), key = uri && `${new URL(uri).origin} ${page}`;
  const [stopped, setStopped] = useState<string>();
  const [failed, setFailed] = useState<string>();
  if (!uri || stopped === key) return <Stopped onOpen={() => setStopped(undefined)} />;
  // The system's own page for this would show the address.
  if (failed === uri) return <View className="flex-1" />;
  return (
    <Page
      // Another page never gets the web view of the one before it.
      key={key}
      uri={uri}
      onLink={onLink}
      onShow={onShow}
      onEdges={onEdges}
      onFail={why => { setFailed(uri); onFail(why); }}
      onStop={() => {
        setStopped(key);
        AccessibilityInfo.announceForAccessibilityWithOptions(t("This page stopped"), { queue: true });
        onStop?.();
      }}
    />
  );
}

function Page({ uri, onLink, onFail, onShow, onEdges, onStop }: Pick<Props, "onLink" | "onFail" | "onShow" | "onEdges"> & { uri: string; onStop: () => void }) {
  const view = useRef<WebView<object>>(null);
  const [answered, setAnswered] = useState(false), [first] = useState(uri);
  // Until the server has answered, the first address is on its way. The library would refuse it under the folder of another.
  const address = answered ? uri : first, folder = folderOf(address);
  /** The newest folder first, then those that the page may still have. */
  const [folders, setFolders] = useState([folder]);
  if (folders[0] !== folder) setFolders([folder, ...folders]);
  /** The only script of the app in a page: its links and files go on under the new address. It gives no answer. */
  const renew = useCallback(() => {
    const [now, ...before] = folders;
    if (before.length) view.current?.injectJavaScript(`try{const base=document.querySelector("base");base.href=${JSON.stringify(before)}.reduce((all,each)=>all.replace(each,()=>${JSON.stringify(now)}),base.href)}catch{}void 0`);
  }, [folders]);
  useEffect(renew, [renew]);

  /** Only the first word counts: more can follow before the view is gone. */
  const told = useRef(false);
  const fail: Props["onFail"] = why => {
    if (told.current) return;
    told.current = true;
    onFail(why);
  };
  const seen = useRef(false);
  const show = () => {
    if (!told.current && !seen.current) onShow?.();
    seen.current = true;
  };
  const late = useEffectEvent(() => fail("unreachable"));
  useEffect(() => {
    if (answered) return;
    const timer = setTimeout(late, SLOW);
    return () => clearTimeout(timer);
  }, [answered]);

  const begun = useRef(false);
  const touch = useRef({ inPlace: false, x: 0, y: 0, ended: -Infinity });
  const moved = ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
    if (Math.hypot(pageX - touch.current.x, pageY - touch.current.y) > TAP.points) touch.current.inPlace = false;
  };
  // The patch adds these, so the library's types do not know them.
  const added = {
    dialogTitle: t("Message from this artifact"),
    // Comes from a look at the screen as soon as something of the page is on it, first without colors on Android.
    onPageEdges: ({ nativeEvent: { top, bottom } }: { nativeEvent: Edges }) => {
      show();
      if (top) onEdges?.({ top, bottom });
    },
  };
  return (
    <View
      className="flex-1 overflow-hidden"
      onTouchStart={({ nativeEvent: { pageX, pageY } }) => { touch.current = { inPlace: true, x: pageX, y: pageY, ended: -Infinity }; }}
      onTouchMove={moved}
      onTouchEnd={() => { if (touch.current.inPlace) touch.current.ended = Date.now(); }}
      onTouchCancel={() => { touch.current.inPlace = false; }}
    >
      <WebView
        {...locked}
        {...added}
        ref={view}
        // With the patch, a new address here loads nothing. The page is then kept to the folder of that one.
        source={{ uri: address }}
        onOpenWindow={({ nativeEvent }) => {
          const link = web(nativeEvent.targetUrl);
          if (!link || isPreview(link, uri) || Date.now() - touch.current.ended >= TAP.within) return;
          // One tap opens one.
          touch.current.ended = -Infinity;
          onLink(link.href);
        }}
        // Both systems start at a tenth and go on with the first bytes of the answer.
        onLoadProgress={({ nativeEvent: { progress } }) => {
          if (progress > 0.15) setAnswered(true);
          // Android is through without having begun if nothing came of the address, such as a download.
          if (Platform.OS === "android" && progress === 1 && !begun.current) fail("problem");
        }}
        onLoad={() => {
          // A page that was on its way during the renewal still has the old address.
          renew();
          // One with nothing in it to see.
          show();
        }}
        // Only Android says this, as soon as it has a page.
        onLoadStart={() => { begun.current = true; }}
        // An iPhone gives up a page that is a download and says only this. With the patch it does not tell of any other download.
        onFileDownload={() => fail("problem")}
        // Both tell of the page itself, never of a picture or a script in it.
        onError={() => fail("unreachable")}
        onHttpError={({ nativeEvent: { statusCode } }) => fail(statusCode === 404 || statusCode === 410 ? "missing" : "problem")}
        onContentProcessDidTerminate={onStop}
        onRenderProcessGone={onStop}
      />
    </View>
  );
}

const folderOf = (address: string) => new URL(".", address).href;

/** A web address. One with a name before the host, such as https://reslope.app@evil.test, only means to mislead. */
function web(address: string) {
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Whether it leads to a preview on the server of that page. Such an address holds the key to an artifact, so it stays in here. */
function isPreview({ hostname, pathname }: URL, page: string) {
  // With a dot at its end it is the same host.
  const [link, own] = [hostname, new URL(page).hostname].map(host => host.replace(/\.$/, ""));
  if (link !== own) return false;
  try {
    return /\/api\/+preview(\/|$)/i.test(decodeURIComponent(pathname));
  } catch {
    return true;
  }
}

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
      <View className="size-13 items-center justify-center rounded-[14px] bg-bg-active"><Icon name="stopped" /></View>
      <Text accessibilityRole="header" className="mt-4 text-center text-[20px]/[27px] font-semibold text-foreground">{t("This page stopped")}</Text>
      <Text className="mt-2.5 text-center text-base text-text-secondary">{t("Your phone closed it, usually to free memory. What you typed in it may be lost.")}</Text>
      <View className="mt-6 self-stretch"><Button label={t("Open again")} onPress={onOpen} /></View>
    </View>
  );
}
