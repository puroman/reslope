// Bun cannot read React Native's own source, so component tests draw with its web version in jsdom.
// They prove what a screen shows and does. How it looks and feels on a phone needs a device.
import { mock } from "bun:test";
import { plugin } from "bun";
import { JSDOM } from "jsdom";
import { cloneElement, createContext, createElement, useContext, useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef } from "react";

const { window } = new JSDOM("", { url: "https://app.example.test", pretendToBeVisual: true });
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
for (const name of ["navigator", "Node", "HTMLElement", "ShadowRoot", "Event", "MouseEvent", "ResizeObserver", "getComputedStyle"]) {
  if (window[name]) globalThis[name] ??= window[name];
}
// Metro gives a picture as what Image takes.
plugin({ name: "pictures", setup: build => { build.onLoad({ filter: /\.png$/ }, ({ path: uri }) => ({ loader: "object", exports: { uri } })); } });
const web = await import("react-native-web");
// As a phone names it.
window.HTMLTextAreaElement.prototype.setSelection = window.HTMLTextAreaElement.prototype.setSelectionRange;
/** What can be read on the screen, without what is there but hidden from everybody. */
globalThis.readable = () => {
  const page = document.body.cloneNode(true);
  for (const each of page.querySelectorAll("[aria-hidden=true]")) each.remove();
  return page.textContent;
};
/** What was read aloud. */
globalThis.announced = [];
/** Whether a screen reader is on, who waits to hear that, and what it was sent to last. */
const readers = new Set();
globalThis.screenReader = { on: false, get told() { return readers.size ? now => { for (const told of [...readers]) told(now); } : undefined; }, at: undefined };
Object.assign(web.AccessibilityInfo, {
  announceForAccessibilityWithOptions: text => { announced.push(text); },
  announceForAccessibility: text => { announced.push(text); },
  isScreenReaderEnabled: async () => screenReader.on,
  addEventListener: (_, told) => { readers.add(told); return { remove: () => { readers.delete(told); } }; },
  sendAccessibilityEvent: view => { screenReader.at = view.getAttribute("aria-label"); },
});
// The web version drops the hint and the classes.
const TextInput = ({ accessibilityHint, className, onLayout, ...props }) => {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- As a phone does it: for a new size, not for a new function.
  useLayoutEffect(() => { onLayout?.({ nativeEvent: { layout: viewSize.named?.[props.accessibilityLabel] ?? viewSize } }); }, [viewSize]);
  return createElement(web.TextInput, { ...props, dataSet: { hint: accessibilityHint, class: className } });
};
/** What the lists on the screen were given, by "list" and "shelf": a test scrolls and pulls with it. */
globalThis.lists = {};
// The web version draws nothing without a layout, and jsdom has none.
const FlatList = props => {
  const { data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent } = props;
  lists[props.horizontal ? "shelf" : "list"] = props;
  return createElement("div", null, ListHeaderComponent, data.map((item, index) => createElement("article", { key: keyExtractor(item) }, renderItem({ item, index }))), ListFooterComponent);
};
const Image = ({ source, onError }) => createElement("img", { src: source.uri, onError });
/** What a screen reader can do with a card, by what it says of the card: the names on offer, and a way to choose one.
    The web version drops these. */
globalThis.cardActions = {};
/** What each button that marks a finger on it was given, by its name. On a phone one that goes with its tap does not hear the end. */
globalThis.pressables = {};
const Pressable = ({ accessibilityActions: offered, onAccessibilityAction, onLayout, ...props }) => {
  const name = props.accessibilityLabel;
  if (props.onPressIn) pressables[name] = props;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- As a phone does it: for a new size, not for a new function.
  useLayoutEffect(() => { onLayout?.({ nativeEvent: { layout: viewSize.named?.[name] ?? viewSize } }); }, [viewSize]);
  useLayoutEffect(() => {
    if (!offered) return;
    const mine = cardActions[name] = { names: offered.map(({ label }) => label), choose: label => onAccessibilityAction({ nativeEvent: { actionName: offered.find(each => each.label === label).name } }) };
    return () => { if (cardActions[name] === mine) delete cardActions[name]; };
  });
  return createElement(web.Pressable, { ...props, dataSet: { class: props.className } });
};
/** Android's way back: each function that waits for it, the last one first in line. */
globalThis.wayBack = [];
const BackHandler = { exitApp: () => { phone.went.push("exit"); }, addEventListener: (_, back) => { wayBack.push(back); return { remove: () => { wayBack.splice(wayBack.indexOf(back), 1); } }; } };
/** What waits for the keyboard, by the name of the event. */
globalThis.keyboard = {};
const waiting = {};
const Keyboard = { ...web.Keyboard, addListener: (name, told) => {
  const all = waiting[name] ??= new Set();
  all.add(told);
  keyboard[name] = event => { for (const each of all) each(event); };
  return { remove: () => { all.delete(told); if (!all.size) delete keyboard[name]; } };
} };
globalThis.requestAnimationFrame ??= run => setTimeout(run);
/** Where each view is that asks, and how large, with `content` how long what scrolls is, and with `named` where these buttons are. */
globalThis.viewSize = { x: 0, y: 0, width: 400, height: 800 };
/** VoiceOver's own gesture for back, as the page on the screen takes it. An iPhone lays a view that may collapse beside its
    children, and then the gesture does not come from inside them. */
const View = ({ onAccessibilityEscape, onLayout, ...props }) => {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- As a phone does it: for a new size, not for a new function.
  useLayoutEffect(() => { onLayout?.({ nativeEvent: { layout: viewSize } }); }, [viewSize]);
  useEffect(() => {
    if (!onAccessibilityEscape || props.collapsable !== false) return;
    globalThis.voiceOverBack = onAccessibilityEscape;
    return () => { delete globalThis.voiceOverBack; };
  }, [onAccessibilityEscape, props.collapsable]);
  return createElement(web.View, { ...props, dataSet: { class: props.className } });
};
/** The wheel stands for a hand that drags. */
const ScrollView = ({ onContentSizeChange, onScrollBeginDrag, onLayout, ...props }) => {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- As a phone does it: for a new size, not for a new function.
  useLayoutEffect(() => { onLayout?.({ nativeEvent: { layout: viewSize } }); onContentSizeChange?.(viewSize.width, viewSize.content ?? 0); }, [viewSize]);
  return createElement(web.ScrollView, { ...props, onWheel: onScrollBeginDrag });
};
/** It takes Escape for Android's way back, once a fade is over, which jsdom does not draw. */
const Modal = props => createElement(web.Modal, { ...props, animationType: "none", onShow: () => {
  // An iPhone's window ignores what the app had asked for before it was there.
  if (web.Platform.OS === "ios") delete bars.picture;
  props.onShow?.();
} });
const StatusBar = ({ barStyle }) => { useEffect(() => { bars.picture = barStyle; return () => { delete bars.picture; }; }, [barStyle]); return null; };
mock.module("react-native", () => ({ ...web, Modal, StatusBar, BackHandler, Keyboard, View, ScrollView, Pressable, TextInput, FlatList, Image, PlatformColor: name => name,
  Share: { sharedAction: "sharedAction", share: (...asked) => phone.sheet(...asked) } }));

/** The phone's files by name, and what the app sends: a test can take the place of `phone.fetch`. */
globalThis.phone = { files: new Map(), fetch: globalThis.fetch };
/** The folders that an iPhone's backup leaves out. */
phone.leftOut = [];
phone.native = {};
const Drawer = ({ children, open, onNativeStateChange, gestureEnabled }) => {
  useEffect(() => {
    const move = event => { if (gestureEnabled) onNativeStateChange({ nativeEvent: { open: event.detail, eventCount: 1 } }); };
    window.addEventListener("drawer", move);
    return () => window.removeEventListener("drawer", move);
  }, [gestureEnabled, onNativeStateChange]);
  return createElement("div", null, children[0], open && createElement("nav", null, children.slice(1)));
};
const Carousel = ({ children }) => createElement("div", { "data-drawer-carousel": "" }, children);
mock.module("expo", () => ({ requireNativeView: (_, view) => view === "BlurDrawerView" ? Drawer : view === "BlurDrawerCarouselView" ? Carousel : ({ children }) => children, uuid: { v4: () => crypto.randomUUID() }, requireNativeModule: () => ({ leaveOut(folder) { phone.leftOut.push(folder); } }),
  requireOptionalNativeModule: name => phone.native[name] ?? null }));
mock.module("expo/fetch", () => ({ fetch: (...request) => phone.fetch(...request) }));
/** Where the app's own pages wanted to go. */
phone.went = [];
/** The phone's secure store, and what a test makes the system's browser do. */
Object.assign(phone, { secrets: new Map(), browser: async () => ({ type: "cancel" }) });
const refuses = () => { if (phone.locked) throw new Error("The keychain is locked"); };
mock.module("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: "after first unlock, this device only",
  getItemAsync: async name => { refuses(); return phone.secrets.get(name)?.value ?? null; },
  setItemAsync: async (name, value, options) => { refuses(); phone.secrets.set(name, { value, ...options }); },
  deleteItemAsync: async name => { refuses(); phone.secrets.delete(name); },
}));
mock.module("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: (algorithm, bytes) => crypto.subtle.digest(algorithm, bytes),
  getRandomValues: bytes => crypto.getRandomValues(bytes),
  randomUUID: () => crypto.randomUUID(),
}));
/** What a test makes the systems do with a file: Android's question for a place, and the iPhone's sheet. */
Object.assign(phone, { place: async () => ({ resultCode: 0 }), sheet: async () => ({ action: "dismissedAction" }) });
mock.module("expo-intent-launcher", () => ({ startActivityAsync: (...asked) => phone.place(...asked) }));
mock.module("expo-web-browser", () => ({ openAuthSessionAsync: (...asked) => phone.browser(...asked), dismissBrowser: async () => phone.dismiss() }));
phone.dismiss = () => { throw new Error("There is no web browser to dismiss"); };
const at = (folder, ...names) => [folder.path ?? folder, ...names].join("/");
mock.module("expo-file-system", () => {
  class Directory {
    constructor(...path) { this.path = at(...path); }
    get name() { return this.path.split("/").at(-1); }
    get uri() { return `file:///${this.path}/`; }
    // One that is empty is as good as none here.
    get exists() { return this.all().length > 0; }
    all() { return [...phone.files.keys()].filter(name => name.startsWith(`${this.path}/`)); }
    create() {}
    list() {
      const inside = this.all().map(name => name.slice(this.path.length + 1).split("/"));
      return [...new Map(inside.map(([name, ...more]) => [name, more.length ? new Directory(this, name) : new File(this, name)])).values()];
    }
    delete() {
      if (phone.stuck) throw new Error("Not now");
      if (!this.exists) throw new Error("Not there");
      for (const name of this.all()) phone.files.delete(name);
    }
    // In one step. This object then stands for the new place.
    moveSync(to) {
      if (phone.ends) throw new Error("The app was ended");
      if (to.exists) throw new Error("Already there");
      for (const name of this.all()) {
        phone.files.set(to.path + name.slice(this.path.length), phone.files.get(name));
        phone.files.delete(name);
      }
      this.path = to.path;
    }
  }
  class File {
    // An address of the system stands for a file outside the app.
    constructor(folder, ...names) { Object.assign(this, { path: at(folder, ...names).replace("file:///", ""), name: names.at(-1) }); }
    get uri() { return `file:///${this.path}`; }
    // Android looks only at a name without spaces.
    get type() { return /^[^\s#]+\.csv$/.test(this.name) ? "text/csv" : ""; }
    // Expo says the same of a file that it may not read.
    get exists() { return !phone.unreadable && !phone.unseen?.test(this.path) && phone.files.has(this.path); }
    get size() { return Buffer.byteLength(this.textSync() ?? ""); }
    textSync() { return phone.files.get(this.path); }
    async bytes() { return Buffer.from(this.textSync()); }
    async write(bytes) { this.writeSync(String(bytes)); }
    writeSync(text, { encoding, append } = {}) {
      if (encoding) text = Buffer.from(text, encoding).toString();
      if (text instanceof Uint8Array) text = Buffer.from(text).toString();
      if (append) text = (this.textSync() ?? "") + text;
      if (phone.unreadable) throw new Error("No access");
      if (phone.full) {
        phone.files.set(this.path, text.slice(0, 1));
        throw new Error("No space left");
      }
      phone.files.set(this.path, text);
    }
    delete() { phone.files.delete(this.path); }
    // As on both systems, what is in the way goes first and the move comes second.
    moveSync(to, { overwrite } = {}) {
      // An iPhone looks itself, and finds also what Expo says is missing.
      if (phone.files.has(to.path) && !overwrite) throw new Error("Already there");
      phone.files.delete(to.path);
      if (phone.ends) throw new Error("The app was ended");
      phone.files.set(to.path, phone.files.get(this.path));
      phone.files.delete(this.path);
    }
  }
  return { FileMode: { ReadOnly: "r" }, Paths: { document: "documents", cache: "cache", get availableDiskSpace() { return phone.space ?? 1e12; } }, Directory, File };
});
const insets = createContext({ top: 0, right: 0, bottom: 0, left: 0 });
// Nothing at all on Android.
mock.module("react-native-screens/experimental", () => ({ ScrollToTopGuard: ({ children, ...view }) => web.Platform.OS === "ios" ? createElement(web.View, { ...view, testID: "guard", "aria-modal": view.accessibilityViewIsModal }, children) : children }));
mock.module("react-native-safe-area-context", () => ({ SafeAreaInsetsContext: insets, useSafeAreaInsets: () => useContext(insets) }));
const button = ({ onPress, onClick, icon, accessibilityLabel, label, modifiers = [], children }) =>
  createElement("button", { onClick: onPress ?? onClick, "data-icon": icon, "aria-label": accessibilityLabel, ...Object.assign({}, ...modifiers) }, children ?? label);
const box = ({ children }) => createElement("div", null, children);
const Toolbar = Object.assign(box, { Button: button, View: box, SearchBarSlot: () => null, Menu: box, MenuAction: button });
/** The iPhone's search field: what it was given last, and what the app told it. */
globalThis.searchBar = { told: [] };
const SearchBar = props => {
  Object.assign(searchBar, props);
  useImperativeHandle(props.ref, () => ({ cancelSearch: () => searchBar.told.push("cancel"), focus: () => searchBar.told.push("focus"), blur: () => searchBar.told.push("blur"), setText: text => searchBar.told.push(text) }));
  return null;
};
// The parts of the router that a screen under test uses. A test puts the route's parameters into the page's address.
/** The menus of the cards on the screen, by what a screen reader says of the card: the function of each item. */
globalThis.cardMenus = {};
const TextLink = ({ children, ...props }) => createElement(web.Text, props, children);
const CardLink = ({ children, ...props }) => {
  const [{ props: { children: card } }, { props: { children: items } }] = children;
  const { accessibilityLabel: name } = card.props;
  useLayoutEffect(() => {
    const menu = cardMenus[name] = Object.fromEntries(items.flat().flatMap(({ props }) => props.inline ? props.children : { props }).map(({ props }) => [props.children, props.onPress]));
    return () => { if (cardMenus[name] === menu) delete cardMenus[name]; };
  });
  return cloneElement(card, { onPress: props.onPress });
};
const Link = Object.assign(props => createElement(props.asChild ? CardLink : TextLink, props), { Trigger: () => null, Menu: () => null, MenuAction: () => null });
/** Which way each screen of the app may turn, by its route, and `all` the others. */
globalThis.orientations = {};
/** The app's navigator. It opens no screen here. */
const Navigator = ({ screenOptions, children }) => {
  orientations.all = screenOptions.orientation;
  for (const { props: { name, options } } of [children].flat()) orientations[name] = options.orientation;
  return null;
};
mock.module("expo-router", () => ({
  useIsFocused: () => true,
  Link, DarkTheme: { dark: true, colors: {} }, DefaultTheme: { dark: false, colors: {} }, ThemeProvider: box,
  Stack: Object.assign(Navigator, { Screen: ({ options }) => { const { title, headerLeft, statusBarStyle } = options; useEffect(() => { if (statusBarStyle) bars.clock = statusBarStyle; if (options.headerStyle) header.options = options; }); return title && createElement(web.Text, { role: "heading" }, headerLeft ? headerLeft({}) : title); }, SearchBar, Toolbar }),
  Redirect: ({ href }) => { useEffect(() => { phone.went.push(`redirect ${href}`); }, [href]); return null; },
  router: Object.fromEntries(["navigate", "push", "dismissTo", "dismissAll", "replace", "back"].map(way => [way, to => { phone.went.push(to === undefined ? way : `${way} ${typeof to === "string" ? to : JSON.stringify(to)}`); }]).concat([["canDismiss", () => true]])),
  // A "leave" event stands for another screen that opens over this one, and "back" for its end.
  useIsFocused: () => {
    const [focused, focus] = useReducer((_, next) => next, true);
    useEffect(() => {
      const leave = () => focus(false), back = () => focus(true);
      window.addEventListener("leave", leave);
      window.addEventListener("back", back);
      return () => { window.removeEventListener("leave", leave); window.removeEventListener("back", back); };
    }, []);
    return focused;
  },
  useFocusEffect: effect => {
    const behind = useRef(false);
    useEffect(() => {
      let end = behind.current ? undefined : effect();
      const stop = () => { end?.(); end = undefined; };
      const leave = () => { behind.current = true; stop(); }, back = () => { behind.current = false; stop(); end = effect(); };
      window.addEventListener("leave", leave);
      window.addEventListener("back", back);
      return () => { window.removeEventListener("leave", leave); window.removeEventListener("back", back); stop(); };
    }, [effect]);
  },
  usePreventRemove: (guard, onBack) => {
    const stop = useRef();
    useEffect(() => {
      if (guard) stop.current = BackHandler.addEventListener("hardwareBackPress", () => { onBack(); return true; }).remove;
      return () => { stop.current?.(); stop.current = undefined; };
    }, [guard, onBack]);
    return () => { stop.current?.(); stop.current = undefined; };
  },
  useLocalSearchParams: () => Object.fromEntries(new URLSearchParams(window.location.search)),
}));
mock.module("expo-router/react-navigation", () => ({ useHeaderHeight: () => 0, useTheme: () => ({ dark: theme.dark }) }));
globalThis.replaceFile = (path, exports) => mock.module(new URL(path, import.meta.url).pathname, () => exports);
/** How the clock and Android's buttons are drawn now, and both in the window of Android's sheet. */
globalThis.bars = {};
/** The options of the last header with a color of its own. */
globalThis.header = {};
const bar = name => ({ style }) => { useEffect(() => { bars[name] = style; }, [style]); return null; };
mock.module("expo-status-bar", () => ({ StatusBar: bar("clock") }));
mock.module("expo-navigation-bar", () => ({ NavigationBar: bar("buttons") }));
mock.module("expo-constants", () => ({ default: { expoConfig: { version: "1.2.3" }, platform: { ios: { buildNumber: "16" } } } }));
/** What the update service says, and how often the app was started anew. */
globalThis.updates = { currentlyRunning: { isEmbeddedLaunch: true, createdAt: new Date(0) }, isUpdatePending: false, restarts: 0 };
mock.module("expo-updates", () => ({ useUpdates: () => updates, reloadAsync: async () => { updates.restarts++; throw new Error("Not now"); } }));
const fade = { duration: () => fade, reduceMotion: () => fade };
/** Every view whose place can change, so that it is drawn again when a value does. A movement is over at once. */
const moving = new Set();
/** With "Reduce Motion", and how often something has moved nevertheless. A movement stops `short` of its end. */
globalThis.stillness = { on: false, moves: 0, fades: 0, short: 0 };
const Moving = ({ style, entering, exiting, ...props }) => {
  const [, again] = useReducer(count => count + 1, 0);
  useLayoutEffect(() => { moving.add(again); return () => { moving.delete(again); }; }, []);
  return createElement(web.View, { ...props, style: [style].flat(9).map(each => each?.now?.() ?? each) });
};
mock.module("react-native-reanimated", () => ({ default: { View: Moving }, useSharedValue: first => { const { current } = useRef({ now: first }); return useRef({ get: () => current.now, set: next => { if (Object.is(current.now, next)) return; current.now = next; for (const again of [...moving]) again(); } }).current; },
  useDerivedValue: get => ({ get }), useAnimatedStyle: now => ({ now }), withTiming: (to, { reduceMotion } = {}) => { if (reduceMotion === "never") stillness.fades++; return to; }, withSpring: to => { stillness.moves++; return to - stillness.short; },
  interpolate: (value, [from, to], [first, last]) => first + (last - first) * Math.max(0, Math.min(1, (value - from) / (to - from))),
  FadeInDown: null, FadeOutDown: null, FadeIn: fade, FadeOut: fade, Keyframe: class { duration() { return this; } }, ReduceMotion: { Never: "never" }, useReducedMotion: () => stillness.on }));
mock.module("react-native-worklets", () => ({ scheduleOnRN: (run, ...given) => run(...given) }));
/** Fingers need a device. A test can do with this what the last drag hears. */
globalThis.finger = {};
const gesture = () => ({}), pan = heard => { globalThis.finger = heard; return {}; };
mock.module("react-native-gesture-handler", () => ({ GestureDetector: box, GestureHandlerRootView: ({ children }) => createElement("div", { "data-gestures": "" }, children), usePanGesture: pan, usePinchGesture: gesture, useSimultaneousGestures: gesture, useTapGesture: gesture }));
/** A finger draws the row to the right: here that is a double click. */
const Swipeable = ({ ref, enabled, onSwipeableWillOpen, children }) => {
  useImperativeHandle(ref, () => ({ close() {} }));
  return createElement("div", { onDoubleClick: enabled ? onSwipeableWillOpen : undefined }, children);
};
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: Swipeable }));
/** The theme the app asked for last, and the one that what lies behind the pages was made for. */
globalThis.theme = { asked: undefined, behind: undefined, dark: false };
mock.module("expo-system-ui", () => ({ setBackgroundColorAsync: async () => { theme.behind = theme.asked; } }));
/** A color is its name here. The two that a system makes its own bars by are real. */
const variable = name => name.startsWith("--color-") ? { "--color-paper": "#ffffff", "--color-ink": "#000000" }[name] ?? name.replace("--color-", "") : 16;
mock.module("react-native-svg", () => ({ default: "svg", Path: "path" }));
mock.module("uniwind", () => ({ Uniwind: { updateCSSVariables: (mode, values) => { (theme.variables ??= {})[mode] = values; }, setTheme: name => { theme.asked = name; }, getCSSVariable: variable }, useCSSVariable: names => names.map(variable) }));

/** What the web view was told last. */
globalThis.webView = { scripts: [] };
mock.module("react-native-webview", () => ({ WebView: props => {
  webView.told = props;
  useImperativeHandle(props.ref, () => ({ injectJavaScript: script => { webView.scripts.push(script); } }), []);
  useEffect(() => { webView.made = (webView.made ?? 0) + 1; }, []);
  return createElement("iframe");
} }));

// The systems' own parts, as plain elements. A modifier that handles a tap or a switch becomes its attribute, the others do nothing.
const toggle = ({ label, isOn, onIsOnChange, children }) => createElement("button", { role: "switch", "aria-checked": isOn, onClick: () => onIsOnChange(!isOn) }, label ?? children);
const symbol = ({ name, systemName, accessibilityLabel }) => createElement("i", { "data-icon": name ?? systemName, "aria-label": accessibilityLabel });
const section = ({ title, header, footer, children }) => createElement("section", null, title && createElement("h3", null, title), header, children, footer);
const listItem = ({ modifiers = [], leading, supportingText, trailing, children }) =>
  createElement(modifiers.length ? "button" : "div", Object.assign({}, ...modifiers), leading, children, supportingText, trailing);
const heading = ({ children }) => createElement("h2", null, children);
const text = ({ modifiers = [], children }) => createElement("span", Object.assign({}, ...modifiers), children);
const nothing = () => ({});
mock.module("@expo/ui", () => ({
  Host: box, RNHostView: box, Text: text, ListItem: listItem, FieldGroup: { Section: section, SectionHeader: box, SectionFooter: box },
  Icon: Object.assign(symbol, { select: ({ ios }) => ios }),
}));
mock.module("@expo/ui/community/segmented-control", () => ({ SegmentedControl: ({ values, selectedIndex, onChange }) =>
  createElement("div", { role: "tablist" }, values.map((name, index) => createElement("button", { key: name, role: "tab", "aria-selected": index === selectedIndex, onClick: () => onChange({ nativeEvent: { selectedSegmentIndex: index } }) }, name))) }));
/** On an iPhone what is in here keeps clear of the clock and the lower edge by itself, unless it is told not to. */
const host = ({ ignoreSafeArea = "none", children }) => createElement("div", { "data-ignores": ignoreSafeArea }, children);
/** As in SwiftUI, what it holds is made anew when it gets another modifier or loses one. */
const stack = ({ modifiers = [], children }) => createElement("div", { ...Object.assign({}, ...modifiers), key: modifiers.length }, children);
mock.module("@expo/ui/swift-ui", () => ({
  Alert: Object.assign(alert, { Trigger: () => null, Message: box, Actions: box }),
  Button: button, ControlGroup: box, Form: box, Host: host, HStack: box, VStack: stack, RNHostView: box, Spacer: () => null, Text: text, Image: symbol, Section: section, Toggle: toggle,
  Menu: ({ label, children }) => createElement("nav", null, label, children),
  Overlay: Object.assign(box, { Content: box }),
  // It slides away for as long as a test says.
  // A double click swipes it away.
  BottomSheet: ({ isPresented, onIsPresentedChange, children }) => (isPresented || phone.slides) && createElement("div", { role: "dialog", onDoubleClick: () => onIsPresentedChange?.(false) }, children),
  Picker: ({ label, selection, onSelectionChange, children }) => createElement("fieldset", null, label, children.map((option, index) => createElement("button", { key: index, role: "menuitemradio", "aria-checked": index === selection, onClick: () => onSelectionChange(index) }, option))),
  LabeledContent: ({ label, children }) => createElement("div", null, createElement("span", null, label), children),
}));
mock.module("@expo/ui/swift-ui/modifiers", () => Object.fromEntries(
  ["accessibilityAddTraits", "accessibilityElement", "accessibilityHidden", "background", "buttonBorderShape", "buttonStyle", "contentShape", "controlSize", "frame", "glassEffect", "labelStyle",
    "ignoreSafeArea", "lineLimit", "menuOrder", "menuStyle", "offset", "padding", "presentationBackground", "presentationBackgroundInteraction", "presentationDragIndicator", "font", "foregroundStyle", "listRowBackground", "listRowInsets", "multilineTextAlignment", "pickerStyle", "tag", "scrollContentBackground", "scrollEdgeEffectStyle", "tint"].map(name => [name, nothing])
    .concat([["disabled", (disabled = true) => ({ disabled })], ["accessibilityLabel", label => ({ "aria-label": label })], ["accessibilityHint", hint => ({ "aria-description": hint })],
      // A double click stands for dragging the sheet to its full height.
      ["presentationDetents", (_, { selection, onSelectionChange }) => ({ "data-height": JSON.stringify(selection), onDoubleClick: () => onSelectionChange("large") })],
       ["shapes", { rectangle: nothing, capsule: nothing, roundedRectangle: nothing }]])));
// As on an iPhone, a tap on a button also closes the alert and says so.
const alert = ({ title, isPresented, onIsPresentedChange, children }) =>
  isPresented && createElement("div", { role: "alertdialog", onClick: () => onIsPresentedChange?.(false) }, title, children);
const dialog = ({ modifiers = [], onDismissRequest, children }) => createElement("div", { ...Object.assign({}, ...modifiers), role: "alertdialog", onClick: event => { if (event.target === event.currentTarget) onDismissRequest(); } }, children);
const menuItem = Object.assign(button, { Text: box, SupportingText: box, LeadingIcon: box, TrailingIcon: box, SelectedLeadingIcon: () => null });
/** A plain box, unless a tap does something. */
const tapped = ({ modifiers = [], children }) => { const { onClick, ...props } = Object.assign({}, ...modifiers); return onClick ? createElement("button", { ...props, onClick }, children) : createElement("div", null, children); };
/** What Android was asked for last: a snackbar, which `end` finishes, and a sheet that slid away, which takes until `sliding` is done.
    Until Compose has drawn it, a snackbar's host refuses: once for `undrawn`. */
globalThis.androidAsked = {};
mock.module("@expo/ui/jetpack-compose", () => ({
  Badge: box, BadgedBox: Object.assign(box, { Badge: box }), IconButton: button, FilledIconButton: button, HorizontalFloatingToolbar: box, Spacer: () => null, RNHostView: box, Snackbar: () => null,
  DropdownMenuPopup: ({ expanded, children }) => expanded && createElement("nav", null, children), DropdownMenuGroup: box, DropdownMenuItem: menuItem,
  SelectableDropdownMenuItem: Object.assign(({ selected, onClick, colors, children }) => createElement("button", { role: "switch", "aria-checked": selected, "data-fill": colors?.[selected ? "selectedContainerColor" : "containerColor"], onClick }, children), menuItem),
  // Android's Back goes to the last of them that hears it, or else it closes the sheet.
  BackHandler: ({ enabled, onBack }) => { useEffect(() => { androidAsked.back = enabled ? onBack : undefined; }); return null; },
  ModalBottomSheet: ({ ref, contentColor, navigationBarContentColor = contentColor, onDismissRequest, children }) => {
    useEffect(() => { androidAsked.dismiss = onDismissRequest; });
    // As in Material with our patch: a light color for what it holds makes the clock of its window light, and the buttons too if they have none of their own.
    const [clock, buttons] = [contentColor, navigationBarContentColor].map(color => ({ "#ffffff": "light", "#000000": "dark", foreground: theme.dark ? "light" : "dark" })[color]);
    useEffect(() => { bars.sheet = { clock, buttons }; return () => { delete bars.sheet; }; }, [clock, buttons]);
    useImperativeHandle(ref, () => ({ hide: async () => { androidAsked.hidden = true; await androidAsked.sliding; } }));
    return createElement("div", { role: "dialog" }, children);
  },
  SnackbarHost: ({ ref }) => {
    // As in Compose, a message waits until the one before it is over.
    const last = useRef();
    useImperativeHandle(ref, () => ({ showSnackbar: async options => {
      if (androidAsked.undrawn) { androidAsked.undrawn = false; throw new Error("No handler registered"); }
      await last.current;
      return last.current = new Promise(end => Object.assign(androidAsked, options, { end }));
    } }));
    return null;
  },
  Host: box, Box: tapped, LazyColumn: box, Row: box, Switch: () => null, Shape: { RoundedCorner: () => null }, Text: text, TextButton: button,
  AlertDialog: Object.assign(dialog, { Title: heading, Text: box, DismissButton: box, ConfirmButton: box }),
}));
mock.module("@expo/ui/jetpack-compose/modifiers", () => ({
  animateContentSize: nothing, fillMaxHeight: nothing, height: nothing, padding: nothing, size: nothing,
  clickable: onClick => ({ onClick }), fillMaxSize: nothing, fillMaxWidth: nothing, testID: id => ({ "data-testid": id }), verticalScroll: nothing,
  background: nothing, clip: nothing, IntrinsicSize: {}, Shapes: {}, weight: nothing, width: nothing, semantics: ({ contentDescription, role, heading }) => ({ "aria-label": contentDescription, role: heading ? "heading" : role }),
  toggleable: (on, onClick, { role } = {}) => ({ "aria-checked": on, onClick, role }),
}));
