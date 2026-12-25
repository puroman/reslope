import { readAddress } from "@reslope/connections/check";
import { useRef, useState } from "react";
import { AccessibilityInfo, Pressable, Text, View, type GestureResponderEvent } from "react-native";
import { WebView, type WebViewProps } from "react-native-webview";
import { t } from "@/i18n";
import { allowsHttp } from "@/settings";
import { Icon } from "./icon";

interface Props {
  /** The server's address for the preview, `/api/preview/…`. The page can move only within its folder. */
  address: string;
  /** A person tapped a link that leads elsewhere, always http or https. The page chose the address, so ask before opening it. */
  onLink: (address: string) => void;
  /** The system ended the page. The view says so itself and offers to open it again. */
  onStop?: () => void;
}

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
  // Without a function here, an iPhone shows a download as a page.
  onFileDownload: () => {},
  // In place of the library's own page in English.
  renderError: () => <View />,
};

/** An iPhone does not tell a tap on a link from a click by a script, so a link counts only this soon after a touch
    that ended where it began. A page learns of a touch at its start, when the person may only want to scroll. */
const TAP = { within: 1000, points: 10 };

/** Shows a page that nobody vouches for. It reaches no message to the app, no account, no file and no other address. */
export function ArtifactView({ address, onLink, onStop }: Props) {
  const uri = preview(address);
  const [stopped, setStopped] = useState<string>();
  const touch = useRef({ inPlace: false, x: 0, y: 0, ended: -Infinity });
  const moved = ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
    if (Math.hypot(pageX - touch.current.x, pageY - touch.current.y) > TAP.points) touch.current.inPlace = false;
  };
  if (!uri || stopped === uri) return <Stopped onOpen={() => setStopped(undefined)} />;
  const stop = () => {
    setStopped(uri);
    AccessibilityInfo.announceForAccessibilityWithOptions(t("This page stopped"), { queue: true });
    onStop?.();
  };
  // The patch adds `dialogTitle`, so the library's types do not know it.
  const title = { dialogTitle: t("Message from this artifact") };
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
        {...title}
        // Another page never gets the web view of the one before it.
        key={uri}
        source={{ uri }}
        onOpenWindow={({ nativeEvent }) => {
          const link = web(nativeEvent.targetUrl);
          if (link && Date.now() - touch.current.ended < TAP.within) onLink(link.href);
        }}
        onContentProcessDidTerminate={stop}
        onRenderProcessGone={stop}
      />
    </View>
  );
}

/** A web address. One with a name before the host, such as https://reslope.app@evil.test, only means to mislead. */
function web(address: string) {
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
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
      <Pressable
        accessibilityRole="button"
        android_ripple={{ borderless: false }}
        className="mt-6 min-h-12.5 items-center justify-center self-stretch overflow-hidden rounded-full bg-primary px-4.5 ios:active:opacity-80"
        onPress={onOpen}
      >
        <Text className="text-base font-medium text-primary-foreground">{t("Open again")}</Text>
      </Pressable>
    </View>
  );
}
