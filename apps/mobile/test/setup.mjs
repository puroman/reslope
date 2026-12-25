// Bun cannot read React Native's own source, so component tests draw with its web version in jsdom.
// They prove what a screen shows and does. How it looks and feels on a phone needs a device.
import { mock } from "bun:test";
import { JSDOM } from "jsdom";
import { createElement, useEffect } from "react";

const { window } = new JSDOM("", { url: "https://app.example.test", pretendToBeVisual: true });
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
for (const name of ["navigator", "Node", "HTMLElement", "ShadowRoot", "Event", "MouseEvent", "ResizeObserver", "getComputedStyle"]) {
  if (window[name]) globalThis[name] ??= window[name];
}
const web = await import("react-native-web");
mock.module("react-native", () => web);
mock.module("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
const button = ({ onPress, onClick, icon, accessibilityLabel, label, children }) =>
  createElement("button", { onClick: onPress ?? onClick, "data-icon": icon, "aria-label": accessibilityLabel }, children ?? label);
const box = ({ children }) => createElement("div", null, children);
const Toolbar = Object.assign(box, { Button: button });
// The parts of the router that a screen under test uses. A test puts the route's parameters into the page's address.
mock.module("expo-router", () => ({
  Link: web.Text,
  Stack: { Screen: ({ options: { title } }) => title && createElement(web.Text, { role: "heading" }, title), Toolbar },
  useFocusEffect: useEffect,
  useLocalSearchParams: () => Object.fromEntries(new URLSearchParams(window.location.search)),
}));
mock.module("uniwind", () => ({ useCSSVariable: names => names.map(name => name.replace("--color-", "")) }));

// The systems' own parts, as plain elements. A modifier that handles a tap or a switch becomes its attribute, the others do nothing.
const toggle = ({ label, isOn, onIsOnChange }) => createElement("button", { role: "switch", "aria-checked": isOn, onClick: () => onIsOnChange(!isOn) }, label);
const symbol = ({ name, systemName }) => createElement("i", { "data-icon": name ?? systemName });
const section = ({ header, footer, children }) => createElement("section", null, header, children, footer);
const listItem = ({ modifiers = [], leading, supportingText, trailing, children }) =>
  createElement(modifiers.length ? "button" : "div", Object.assign({}, ...modifiers), leading, children, supportingText, trailing);
const heading = ({ children }) => createElement("h2", null, children);
const text = ({ children }) => createElement("span", null, children);
const nothing = () => ({});
mock.module("@expo/ui", () => ({
  Host: box, RNHostView: box, Text: text, ListItem: listItem, FieldGroup: { Section: section, SectionHeader: heading, SectionFooter: box },
  Icon: Object.assign(symbol, { select: ({ ios }) => ios }),
}));
mock.module("@expo/ui/swift-ui", () => ({
  Alert: Object.assign(alert, { Trigger: () => null, Message: box, Actions: box }),
  Button: button, Form: box, Host: box, HStack: box, VStack: box, RNHostView: box, Spacer: () => null, Text: text, Image: symbol, Section: section, Toggle: toggle,
  LabeledContent: ({ label, children }) => createElement("div", null, createElement("span", null, label), children),
}));
mock.module("@expo/ui/swift-ui/modifiers", () => Object.fromEntries(
  ["accessibilityHidden", "background", "font", "foregroundStyle", "listRowBackground", "listRowInsets", "scrollContentBackground", "scrollEdgeEffectStyle"].map(name => [name, nothing])));
// As on an iPhone, a tap on a button also closes the alert and says so.
const alert = ({ title, isPresented, onIsPresentedChange, children }) =>
  isPresented && createElement("div", { role: "alertdialog", onClick: () => onIsPresentedChange?.(false) }, title, children);
const dialog = ({ modifiers = [], onDismissRequest, children }) => createElement("div", { ...Object.assign({}, ...modifiers), role: "alertdialog", onClick: event => { if (event.target === event.currentTarget) onDismissRequest(); } }, children);
mock.module("@expo/ui/jetpack-compose", () => ({
  Host: box, Box: box, LazyColumn: box, Row: box, Switch: () => null, Text: text, TextButton: button,
  AlertDialog: Object.assign(dialog, { Title: heading, Text: box, DismissButton: box, ConfirmButton: box }),
}));
mock.module("@expo/ui/jetpack-compose/modifiers", () => ({
  clickable: onClick => ({ onClick }), fillMaxSize: nothing, fillMaxWidth: nothing, testID: id => ({ "data-testid": id }), verticalScroll: nothing,
  toggleable: (on, onClick, { role }) => ({ "aria-checked": on, onClick, role }),
}));
