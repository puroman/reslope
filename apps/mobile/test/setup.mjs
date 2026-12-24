// Bun cannot read React Native's own source, so component tests draw with its web version in jsdom.
// They prove what a screen shows and does. How it looks and feels on a phone needs a device.
import { mock } from "bun:test";
import { JSDOM } from "jsdom";
import { useEffect } from "react";

const { window } = new JSDOM("", { url: "https://app.example.test", pretendToBeVisual: true });
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
for (const name of ["navigator", "Node", "HTMLElement", "ShadowRoot", "Event", "MouseEvent", "ResizeObserver", "getComputedStyle"]) {
  if (window[name]) globalThis[name] ??= window[name];
}
const web = await import("react-native-web");
mock.module("react-native", () => web);
mock.module("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
// The parts of the router that a screen under test uses. A test puts the route's parameters into the page's address.
mock.module("expo-router", () => ({
  Link: web.Text,
  Stack: { Screen: () => null },
  useFocusEffect: useEffect,
  useLocalSearchParams: () => Object.fromEntries(new URLSearchParams(window.location.search)),
}));
