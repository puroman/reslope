import { setClock } from "./expo-router";
import React, { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState } from "react";
import { Platform, through, useColorScheme, View } from "./react-native";

// ---------- BlurDrawer native views (apps/mobile/src/parts/drawer.tsx) ----------
const BlurDrawerView = ({ children, open, onNativeStateChange, gestureEnabled, blurRadius = 24, bottomFade = 0, tintNear, tintFar, style }: any) => {
  const arr = React.Children.toArray(children);
  const main = arr[0];
  const panel = arr[1];
  const footer = arr[2];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onNativeStateChange?.({ nativeEvent: { open: false, eventCount: 1 } });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onNativeStateChange]);

  return (
    <div style={{ position: "relative", flex: 1, width: "100%", height: "100%", overflow: "hidden", ...style }}>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column" }}>{main}</div>
      {open && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 60,
            background: `linear-gradient(to right, ${tintNear ?? "rgba(220,222,222,0.82)"} 0%, ${tintNear ?? "rgba(220,222,222,0.78)"} 78%, ${tintFar ?? "rgba(249,251,251,0.45)"} 100%)`,
            backdropFilter: `saturate(1.5) blur(${blurRadius}px)`,
            WebkitBackdropFilter: `saturate(1.5) blur(${blurRadius}px)`,
            animation: "fade-in 160ms ease-out",
          }}
        >
          {/* Tap right edge to close drawer, matching real iOS/Android BlurDrawer */}
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => gestureEnabled && onNativeStateChange?.({ nativeEvent: { open: false, eventCount: 1 } })}
            style={{ position: "absolute", inset: 0, border: 0, background: "transparent", cursor: "pointer" }}
          />
          <div style={{ position: "relative", zIndex: 1, width: "100%", height: "100%", pointerEvents: "none" }}>
            {/* As the native view does: what scrolls fades before it reaches the buttons. */}
            <div style={{ pointerEvents: "auto", width: "100%", height: "100%", maskImage: `linear-gradient(to top, transparent ${bottomFade * 0.55}px, #000 ${bottomFade}px)` }}>{panel}</div>
            {footer}
          </div>
        </div>
      )}
    </div>
  );
};

const BlurDrawerPanelView = ({ children, style }: any) => (
  <div style={{ display: "flex", flexDirection: "column", ...style }}>{children}</div>
);

const BlurDrawerFooterView = ({ children, style }: any) => (
  <div style={{ position: "absolute", inset: 0, pointerEvents: "none", ...style }}>
    <div style={{ width: "100%", height: "100%", pointerEvents: "none" }}>{children}</div>
  </div>
);

const BlurDrawerCarouselView = ({ children, style }: any) => (
  <div style={{ display: "flex", flexDirection: "column", ...style }}>{children}</div>
);

export const requireNativeView = (_mod: string, name: string) => {
  if (name === "BlurDrawerView") return BlurDrawerView;
  if (name === "BlurDrawerPanelView") return BlurDrawerPanelView;
  if (name === "BlurDrawerFooterView") return BlurDrawerFooterView;
  if (name === "BlurDrawerCarouselView") return BlurDrawerCarouselView;
  return ({ children }: any) => <>{children}</>;
};
export const requireNativeModule = () => ({ leaveOut() {} });
export const requireOptionalNativeModule = () => null;
export const uuid = { v4: () => crypto.randomUUID() };

// ---------- SafeAreaContext ----------
const defaultInsets = Platform.OS === "ios"
  ? { top: 50, right: 0, bottom: 28, left: 0 }
  : { top: 32, right: 0, bottom: 18, left: 0 };

export const SafeAreaInsetsContext = createContext(defaultInsets);
export const useSafeAreaInsets = () => useContext(SafeAreaInsetsContext);

// ---------- react-native-screens/experimental ----------
export const ScrollToTopGuard = ({ children, style, pointerEvents }: any) => (
  <div {...through(pointerEvents)} style={{ position: style?.position, inset: style === undefined ? undefined : 0, pointerEvents: pointerEvents === "box-none" ? "none" : undefined, ...style }}>
    {children}
  </div>
);

// ---------- uniwind ----------
let themeOverride: string | undefined;
export const Uniwind = {
  setTheme(name: string) {
    themeOverride = name;
    if (name === "dark" || name === "light") {
      document.documentElement.dataset.theme = name;
    }
  },
  getTheme: () => themeOverride,
  getCSSVariable: cssVariable,
};

/** Like Uniwind on a phone, a length is a plain number. A name that is not there stops the page, so the check sees it. */
function cssVariable(name: string): string | number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!value) throw new Error(`The phone frame has no ${name}`);
  return /^-?[\d.]+px$/.test(value) ? parseFloat(value) : value;
}

export function useCSSVariable(names: string[]): (string | number)[] {
  const [, bump] = useReducer(c => c + 1, 0);
  useEffect(() => {
    const obs = new MutationObserver(() => bump());
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-platform"] });
    return () => obs.disconnect();
  }, []);
  return names.map(cssVariable);
}

// ---------- react-native-reanimated ----------
const movingListeners = new Set<() => void>();

const AnimatedView = forwardRef<any, any>(function AnimatedView({ style, entering: _e, exiting: _x, ...props }, ref) {
  const [, bump] = useReducer(c => c + 1, 0);
  useLayoutEffect(() => {
    movingListeners.add(bump);
    return () => { movingListeners.delete(bump); };
  }, []);
  const flat = [style].flat(9).filter(Boolean).map(each => (typeof each?.now === "function" ? each.now() : each));
  return <View ref={ref} {...props} style={flat} />;
});

export const ReanimatedDefault = { View: AnimatedView };
export function useSharedValue<T>(initial: T) {
  const box = useRef({ value: initial });
  return useRef({
    get value() { return box.current.value; },
    set value(next: T) {
      if (Object.is(box.current.value, next)) return;
      box.current.value = next;
      for (const fn of [...movingListeners]) fn();
    },
    get: () => box.current.value,
    set: (next: T) => {
      if (Object.is(box.current.value, next)) return;
      box.current.value = next;
      for (const fn of [...movingListeners]) fn();
    },
  }).current;
}
export function useDerivedValue<T>(fn: () => T) {
  return { get: fn, get value() { return fn(); } };
}
export function useAnimatedStyle(fn: () => any) {
  return { now: fn };
}
export const withTiming = <T,>(to: T) => to;
export const withSpring = <T,>(to: T) => to;
export const interpolate = (value: number, [from, to]: [number, number], [first, last]: [number, number]) => {
  if (to === from) return first;
  const p = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return first + (last - first) * p;
};
const animPreset: any = { duration: () => animPreset, reduceMotion: () => animPreset };
export const FadeIn = animPreset;
export const FadeOut = animPreset;
export const FadeInDown = animPreset;
export const FadeOutDown = animPreset;
export class Keyframe {
  constructor(_def?: any) {}
  duration() { return this; }
}
export const ReduceMotion = { Never: "never" };
export const useReducedMotion = () => false;

// ---------- react-native-worklets ----------
export const scheduleOnRN = (fn: (...args: any[]) => void, ...args: any[]) => fn(...args);

// ---------- react-native-gesture-handler ----------
export const GestureDetector = ({ children }: any) => <>{children}</>;
export const GestureHandlerRootView = ({ children, style }: any) => (
  <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, position: "relative", ...style }}>{children}</div>
);
export const usePanGesture = () => ({});
export const usePinchGesture = () => ({});
export const useSimultaneousGestures = () => ({});
export const useTapGesture = () => ({});

export const ReanimatedSwipeable = forwardRef<any, any>(function ReanimatedSwipeable({ children, enabled, onSwipeableWillOpen }, ref) {
  useImperativeHandle(ref, () => ({ close() {} }), []);
  return <div onDoubleClick={enabled ? onSwipeableWillOpen : undefined}>{children}</div>;
});

// ---------- react-native-webview ----------
export const WebView = forwardRef<any, any>(function WebView({ source, onLoad, onLoadStart, onLoadProgress, onPageEdges }, ref) {
  const frameRef = useRef<HTMLIFrameElement>(null), theme = useColorScheme();
  // CSS safe-area env() values in the inner frame do not include the simulated phone's status bar.
  const sendInsets = () => {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    frame.contentWindow?.postMessage({
      type: "reslope:mock-insets",
      top: Math.max(0, defaultInsets.top - rect.top),
      bottom: Math.max(0, defaultInsets.bottom - (innerHeight - rect.bottom)),
    }, "*");
  };
  useEffect(() => {
    const observer = new ResizeObserver(sendInsets);
    if (frameRef.current) observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, []);
  // On a phone an artifact follows the system. The sample pages wait to be told, as the reader in a browser does.
  const sendTheme = () => frameRef.current?.contentWindow?.postMessage({ __artifactCanvas: theme }, "*");
  useEffect(sendTheme, [theme]);
  useImperativeHandle(ref, () => ({
    injectJavaScript(_script: string) {},
  }), []);

  const rawUri = source?.uri ?? "";
  let src = rawUri;
  const m = /\/api\/preview\/([^/?#]+)/.exec(rawUri);
  if (m) src = `./previews/${decodeURIComponent(m[1])}/index.html`;

  useEffect(() => {
    onLoadStart?.();
    const onMsg = (ev: MessageEvent) => {
      if (ev.source !== frameRef.current?.contentWindow || !ev.data || typeof ev.data !== "object") return;
      if (ev.data.type === "reslope:mock-edges" && ev.data.top) {
        const hex = rgbToHex(ev.data.top);
        onPageEdges?.({ nativeEvent: { top: hex, bottom: hex } });
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [rawUri, onLoadStart, onPageEdges]);

  return (
    <iframe
      ref={frameRef}
      src={src || undefined}
      srcDoc={!src && source?.html ? source.html : undefined}
      title="Artifact preview"
      sandbox="allow-forms allow-modals allow-scripts allow-popups"
      style={{ border: 0, width: "100%", height: "100%", flex: 1, display: "block", background: "var(--color-background)" }}
      onLoad={() => {
        sendTheme();
        sendInsets();
        onLoadProgress?.({ nativeEvent: { progress: 1 } });
        onLoad?.();
      }}
    />
  );
});

function rgbToHex(rgb: string): string {
  if (/^#[0-9a-f]{6}$/i.test(rgb)) return rgb;
  const m = rgb.match(/\d+/g);
  if (!m || m.length < 3) return "#ffffff";
  return "#" + m.slice(0, 3).map(n => Number(n).toString(16).padStart(2, "0")).join("");
}

// ---------- Misc Expo modules ----------
export const StatusBarExpo = ({ style }: { style?: string }) => { React.useEffect(() => { setClock(style); return () => setClock(); }, [style]); return null; };
export const NavigationBarExpo = Object.assign(() => null, { setStyle() {} });
export const ConstantsDefault = { expoConfig: { version: "0.6.3" } };
export const Asset = { fromModule: () => ({ downloadAsync: async () => ({ localUri: null }) }) };
export const setBackgroundColorAsync = async () => {};
export const openAuthSessionAsync = async () => ({ type: "cancel" });
export const openBrowserAsync = async (url: string) => {
  window.parent?.postMessage({ type: "site:toast", text: `Browser sheet: ${url}` }, "*");
  return { type: "dismiss" };
};
export const dismissBrowser = async () => {};
export const startActivityAsync = async () => ({ resultCode: 0 });
export const CryptoDigestAlgorithm = { SHA256: "SHA-256" };
export const digest = (alg: string, bytes: BufferSource) => crypto.subtle.digest(alg, bytes);
export const getRandomValues = <T extends ArrayBufferView<ArrayBuffer>>(bytes: T) => crypto.getRandomValues(bytes);
export const randomUUID = () => crypto.randomUUID();
export const expoFetch = (...args: Parameters<typeof fetch>) => fetch(...args);

export const SecureStore = {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: "after-first-unlock",
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
};

class MockDir {
  path: string;
  constructor(...p: any[]) { this.path = p.map(x => x?.path ?? String(x)).join("/"); }
  get name() { return this.path.split("/").at(-1) ?? ""; }
  get uri() { return `file:///${this.path}/`; }
  get exists() { return false; }
  create() {}
  list() { return []; }
  delete() {}
  moveSync() {}
}
class MockFile {
  path: string;
  name: string;
  constructor(folder: any, ...names: string[]) {
    this.path = [folder?.path ?? String(folder), ...names].join("/");
    this.name = names.at(-1) ?? "";
  }
  get uri() { return `file:///${this.path}`; }
  get type() { return ""; }
  get exists() { return false; }
  get size() { return 0; }
  textSync() { return ""; }
  async bytes() { return new Uint8Array(); }
  async write() {}
  writeSync() {}
  delete() {}
  moveSync() {}
}
export const FileSystem = {
  FileMode: { ReadOnly: "r" },
  Paths: { document: "documents", cache: "cache", availableDiskSpace: 1e11 },
  Directory: MockDir,
  File: MockFile,
};
