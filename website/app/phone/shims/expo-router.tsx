import React, { cloneElement, createContext, useContext, useEffect, useImperativeHandle, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Platform, useColorScheme } from "./react-native";
import { renderGlyph } from "./expo-ui";
import { Search, X } from "lucide-react";

export interface MobileRouteEntry {
  pathname: string;
  params: Record<string, string>;
}

interface RouterStore {
  stack: MobileRouteEntry[];
  push: (to: string | { pathname: string; params?: Record<string, string | undefined> }) => void;
  navigate: (to: string | { pathname: string; params?: Record<string, string | undefined> }) => void;
  replace: (to: string | { pathname: string; params?: Record<string, string | undefined> }) => void;
  back: () => void;
  dismissTo: (to: string) => void;
  dismissAll: () => void;
  resetTo: (entries: Array<string | { pathname: string; params?: Record<string, string | undefined> }>) => void;
  canDismiss: () => boolean;
}

function parseTo(to: string | { pathname: string; params?: Record<string, string | undefined> }): MobileRouteEntry {
  if (typeof to === "string") {
    const [pathPart, qs] = to.split("?");
    const params: Record<string, string> = {};
    if (qs) for (const [k, v] of new URLSearchParams(qs)) params[k] = v;
    return { pathname: pathPart || "/", params };
  }
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(to.params ?? {})) {
    if (v !== undefined) params[k] = String(v);
  }
  return { pathname: to.pathname, params };
}

let activeRouter: RouterStore | null = null;
const routerListeners = new Set<() => void>();

export function createMobileRouter(initial: MobileRouteEntry = { pathname: "/", params: {} }): RouterStore {
  let stack: MobileRouteEntry[] = [initial];
  const notify = () => { for (const fn of routerListeners) fn(); };
  const store: RouterStore = {
    get stack() { return stack; },
    push(to) {
      stack = [...stack, parseTo(to)];
      notify();
    },
    navigate(to) {
      const next = parseTo(to);
      const top = stack[stack.length - 1];
      if (top && top.pathname === next.pathname && JSON.stringify(top.params) === JSON.stringify(next.params)) return;
      stack = [...stack, next];
      notify();
    },
    replace(to) {
      stack = [...stack.slice(0, -1), parseTo(to)];
      notify();
    },
    back() {
      if (stack.length > 1) {
        stack = stack.slice(0, -1);
        notify();
      }
    },
    dismissTo(to) {
      const next = parseTo(to);
      const idx = stack.findIndex(e => e.pathname === next.pathname);
      stack = idx >= 0 ? stack.slice(0, idx + 1) : [next];
      notify();
    },
    dismissAll() {
      stack = [stack[0] ?? { pathname: "/", params: {} }];
      notify();
    },
    resetTo(entries) {
      stack = entries.map(parseTo);
      notify();
    },
    canDismiss: () => stack.length > 1,
  };
  activeRouter = store;
  return store;
}

export function subscribeMobileRouter(fn: () => void) {
  routerListeners.add(fn);
  return () => { routerListeners.delete(fn); };
}

export const router = {
  push: (to: any) => activeRouter?.push(to),
  navigate: (to: any) => activeRouter?.navigate(to),
  replace: (to: any) => activeRouter?.replace(to),
  back: () => activeRouter?.back(),
  dismissTo: (to: any) => activeRouter?.dismissTo(to),
  dismissAll: () => activeRouter?.dismissAll(),
  resetTo: (entries: any[]) => activeRouter?.resetTo(entries),
  canDismiss: () => activeRouter?.canDismiss() ?? false,
};

// Context per active screen for header chrome & portal slots (avoids setState loops on JSX children!)
export interface ScreenChromeState {
  headerShown: boolean;
  title: string;
  hasLeftSlot: boolean;
  /** Not see-through: the page begins below it. */
  solid?: boolean;
  /** The header's own colour, and that of what stands on it. */
  back?: string;
  ink?: string;
}

/** What a screen wants for the clock. Without one it follows the theme. */
let clock: string | undefined;
const clockEars = new Set<() => void>();
export function setClock(next?: string) { clock = next; for (const ear of clockEars) ear(); }
export const useClock = () => useSyncExternalStore(ear => { clockEars.add(ear); return () => clockEars.delete(ear); }, () => clock);

export const RouteParamsCtx = createContext<Record<string, string>>({});
export const ScreenChromeCtx = createContext<{
  chrome: ScreenChromeState;
  update: (patch: Partial<ScreenChromeState>) => void;
  canGoBack: boolean;
  leftSlot: HTMLDivElement | null;
  rightSlot: HTMLDivElement | null;
}>({
  chrome: { headerShown: false, title: "", hasLeftSlot: false },
  update() {},
  canGoBack: false,
  leftSlot: null,
  rightSlot: null,
});

export function useLocalSearchParams<T extends Record<string, string | undefined> = Record<string, string>>(): T {
  return useContext(RouteParamsCtx) as T;
}

export function useIsFocused() {
  return true;
}

export function useFocusEffect(effect: () => void | (() => void)) {
  useEffect(() => effect(), [effect]);
}

export function usePreventRemove(_guard: boolean, _onBack: () => void) {
  return () => {};
}

export function Redirect({ href }: { href: string }) {
  useEffect(() => { router.replace(href); }, [href]);
  return null;
}

export const DarkTheme = { dark: true, colors: {} };
export const DefaultTheme = { dark: false, colors: {} };

const ThemeCtx = createContext<any>(DefaultTheme);
export const ThemeProvider = ({ value, children }: any) => <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;

export function useTheme() {
  const scheme = useColorScheme();
  const ctx = useContext(ThemeCtx);
  return { ...ctx, dark: ctx?.dark ?? scheme === "dark" };
}

export function useHeaderHeight() {
  const { chrome } = useContext(ScreenChromeCtx);
  if (!chrome.headerShown) return 0;
  return Platform.OS === "ios" ? 96 : 64;
}

// ---------- Stack + Toolbar + SearchBar ----------
const ToolbarMenuCtx = createContext<(() => void) | null>(null);

const ToolbarButton = ({ onPress, disabled, icon, accessibilityLabel, tintColor, children }: any) => {
  const isIos = Platform.OS === "ios";
  return (
    <button
      type="button"
      aria-label={accessibilityLabel}
      onClick={onPress}
      disabled={disabled}
      style={{
        opacity: disabled ? 0.4 : undefined,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: isIos ? 38 : 42,
        height: isIos ? 38 : 42,
        padding: children ? "0 12px" : 0,
        borderRadius: 999,
        border: isIos ? "1px solid var(--bar-line, var(--color-border))" : 0,
        background: isIos ? "var(--bar-glass, color-mix(in oklch, var(--color-card) 82%, transparent))" : "transparent",
        backdropFilter: isIos ? "blur(14px)" : undefined,
        color: tintColor ?? "var(--color-foreground)",
        fontSize: 15,
        fontWeight: 500,
        cursor: "pointer",
      }}
    >
      {icon ? renderGlyph(icon, isIos ? 19 : 22, tintColor) : children}
    </button>
  );
};

/** A menu in a menu: `inline` is a part of it, and any other opens in its place. */
const NestedMenu = ({ icon, title, inline, children }: any) => {
  const [open, setOpen] = useState(false);
  if (inline) return (
    <div role="group" aria-label={title} style={{ paddingBottom: 4 }} className="menu-part">
      {title && <div style={{ padding: "8px 12px 2px", fontSize: 13, color: "var(--color-text-secondary)" }}>{title}</div>}
      {children}
    </div>
  );
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}
        style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "10px 12px", border: 0, borderRadius: 10, background: "transparent", color: "var(--color-foreground)", fontSize: 15, textAlign: "left", cursor: "pointer" }}>
        <span style={{ width: 17, flex: "none", display: "inline-flex", rotate: open ? "90deg" : undefined }}>{renderGlyph("chevron.forward", 15)}</span>
        <span style={{ flex: 1 }}>{title}</span>
        {icon && renderGlyph(icon, 17, "var(--color-text-secondary)")}
      </button>
      {open && children}
    </>
  );
};

const ToolbarMenu = (props: any) => useContext(ToolbarMenuCtx) ? <NestedMenu {...props} /> : <RootMenu {...props} />;

const RootMenu = ({ icon, accessibilityLabel, tintColor, children }: any) => {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <ToolbarButton icon={icon} accessibilityLabel={accessibilityLabel} tintColor={tintColor} onPress={() => setOpen(v => !v)} />
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 90 }} />
          <div
            style={{
              position: "absolute",
              right: 0,
              top: 44,
              zIndex: 95,
              minWidth: 220,
              maxHeight: "calc(100dvh - 130px)",
              overflowY: "auto",
              borderRadius: 14,
              background: "var(--color-popover)",
              border: "1px solid var(--color-border)",
              boxShadow: "var(--shadow-lg)",
              padding: 4,
            }}
          >
            <ToolbarMenuCtx.Provider value={() => setOpen(false)}>{children}</ToolbarMenuCtx.Provider>
          </div>
        </>
      )}
    </div>
  );
};

const ToolbarMenuAction = ({ icon, subtitle, isOn, disabled, onPress, children }: any) => {
  const close = useContext(ToolbarMenuCtx);
  return (
    <button
      type="button"
      onClick={() => { close?.(); onPress?.(); }}
      disabled={disabled}
      aria-pressed={isOn}
      style={{
        opacity: disabled ? 0.4 : undefined,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        width: "100%",
        padding: "10px 12px",
        border: 0,
        borderRadius: 10,
        background: "transparent",
        color: "var(--color-foreground)",
        fontSize: 15,
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      {isOn !== undefined && <span style={{ width: 17, flex: "none", display: "inline-flex" }}>{isOn && renderGlyph("checkmark", 17)}</span>}
      <span style={{ flex: 1 }}>{children}{subtitle && <small style={{ display: "block", color: "var(--color-text-secondary)" }}>{subtitle}</small>}</span>
      {icon && renderGlyph(icon, 17, "var(--color-text-secondary)")}
    </button>
  );
};

const Toolbar = Object.assign(
  ({ placement, children }: { placement?: "left" | "right"; children?: ReactNode }) => {
    const { update, leftSlot, rightSlot } = useContext(ScreenChromeCtx);
    useEffect(() => {
      if (placement === "left") {
        update({ hasLeftSlot: Boolean(children) });
        return () => update({ hasLeftSlot: false });
      }
    }, [placement, Boolean(children), update]);
    if (placement === "left" && leftSlot) return createPortal(children, leftSlot);
    if (placement === "right" && rightSlot) return createPortal(children, rightSlot);
    return null;
  },
  {
    Button: ToolbarButton,
    View: ({ children }: any) => <div style={{ display: "inline-flex", alignItems: "center" }}>{children}</div>,
    SearchBarSlot: () => null,
    Menu: ToolbarMenu,
    MenuAction: ToolbarMenuAction,
  },
);

const SearchBar = ({ ref, placeholder, onFocus, onChangeText, onSearchButtonPress, onCancelButtonPress }: any) => {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);

  useImperativeHandle(ref, () => ({
    focus: () => { setFocused(true); onFocus?.(); },
    blur: () => { setFocused(false); },
    cancelSearch: () => { setText(""); setFocused(false); onCancelButtonPress?.(); },
    setText: (next: string) => { setText(next); },
  }), [onFocus, onCancelButtonPress]);

  // iOS bottom integrated liquid-glass search bar!
  if (Platform.OS !== "ios") return null;
  return (
    <div
      style={{
        position: "fixed",
        left: 16,
        right: 16,
        bottom: 24,
        zIndex: 30,
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      <div
        style={{
          flex: 1,
          height: 44,
          borderRadius: 999,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 14px",
          background: "color-mix(in oklch, var(--color-card) 86%, transparent)",
          backdropFilter: "saturate(1.6) blur(18px)",
          border: "1px solid var(--color-border)",
          boxShadow: "var(--shadow-md)",
        }}
      >
        <Search size={17} color="var(--color-muted-foreground)" />
        <input
          type="search"
          value={text}
          placeholder={placeholder ?? "Search"}
          onFocus={() => { setFocused(true); onFocus?.(); }}
          onChange={e => { setText(e.target.value); onChangeText?.({ nativeEvent: { text: e.target.value } }); }}
          onKeyDown={e => { if (e.key === "Enter") onSearchButtonPress?.(); }}
          style={{
            flex: 1,
            border: 0,
            outline: 0,
            background: "transparent",
            color: "var(--color-foreground)",
            fontSize: 16,
            minWidth: 0,
          }}
        />
        {text && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => { setText(""); onChangeText?.({ nativeEvent: { text: "" } }); }}
            style={{ border: 0, background: "transparent", padding: 2, cursor: "pointer", color: "var(--color-muted-foreground)", display: "inline-flex" }}
          >
            <X size={16} />
          </button>
        )}
      </div>
      {focused && (
        <button
          type="button"
          onClick={() => { setText(""); setFocused(false); onCancelButtonPress?.(); }}
          style={{
            height: 44,
            padding: "0 14px",
            borderRadius: 999,
            border: "1px solid var(--color-border)",
            background: "color-mix(in oklch, var(--color-card) 88%, transparent)",
            backdropFilter: "blur(16px)",
            color: "var(--color-foreground)",
            fontSize: 15,
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
      )}
    </div>
  );
};

export const Stack = Object.assign(
  ({ children }: any) => <>{children}</>,
  {
    Screen: ({ options }: { options?: any }) => {
      const { update, leftSlot } = useContext(ScreenChromeCtx);
      const headerShown = Boolean(options?.headerShown ?? false);
      const title = String(options?.headerTitle ?? options?.title ?? "");
      const solid = options?.headerTransparent === false, own = solid && options?.headerTintColor, back = own ? options.headerStyle?.backgroundColor : undefined, ink = own || undefined;
      const hasHeaderLeft = typeof options?.headerLeft === "function";
      useEffect(() => {
        update({ headerShown, title, hasLeftSlot: hasHeaderLeft, solid, back, ink });
      }, [headerShown, title, hasHeaderLeft, solid, back, ink, update]);
      const style = options?.statusBarStyle;
      useEffect(() => { if (style) { setClock(style); return () => setClock(); } }, [style]);
      if (hasHeaderLeft && leftSlot) {
        return createPortal(options.headerLeft({}), leftSlot);
      }
      return null;
    },
    Toolbar,
    SearchBar,
  },
);

// ---------- Link + Card context menu ----------
function extractMenuItems(nodes: ReactNode): Array<{ title: string; icon?: any; destructive?: boolean; onPress?: () => void }> {
  const result: Array<{ title: string; icon?: any; destructive?: boolean; onPress?: () => void }> = [];
  React.Children.forEach(nodes, child => {
    if (!React.isValidElement(child)) return;
    const p: any = child.props;
    if ((child.type as any)?.__linkRole === "action") {
      result.push({ title: String(p.children ?? ""), icon: p.icon, destructive: p.destructive, onPress: p.onPress });
    } else if (p?.children) {
      result.push(...extractMenuItems(p.children));
    }
  });
  return result;
}

const LinkImpl = ({ asChild, onPress, children }: any) => {
  const [menuOpen, setMenuOpen] = useState(false);
  if (!asChild) return <span>{children}</span>;
  const arr = React.Children.toArray(children);
  const trigger = arr.find((c: any) => c?.type?.__linkRole === "trigger") as ReactElement<any> | undefined;
  const menu = arr.find((c: any) => c?.type?.__linkRole === "menu") as ReactElement<any> | undefined;
  const card = trigger?.props?.children;
  const items = menu ? extractMenuItems(menu.props.children) : [];

  if (!React.isValidElement(card)) return null;
  const cloned = cloneElement(card as ReactElement<any>, {
    onPress: (e: any) => onPress?.({ preventDefault() {}, ...e }),
    onLongPress: items.length ? () => setMenuOpen(true) : undefined,
    onContextMenu: items.length ? (e: any) => { e.preventDefault(); setMenuOpen(true); } : undefined,
  });

  return (
    <div style={{ position: "relative" }}>
      {cloned}
      {menuOpen && items.length > 0 && (
        <>
          <div onClick={() => setMenuOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 90, background: "color-mix(in srgb, var(--color-ink) 22%, transparent)" }} />
          <div
            role="menu"
            style={{
              position: "fixed",
              left: "50%",
              top: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 95,
              minWidth: 230,
              borderRadius: 16,
              background: "var(--color-popover)",
              border: "1px solid var(--color-border)",
              boxShadow: "var(--shadow-lg)",
              overflow: "hidden",
            }}
          >
            {items.map((item, i) => (
              <button
                key={i}
                type="button"
                onClick={() => { setMenuOpen(false); item.onPress?.(); }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  width: "100%",
                  padding: "11px 16px",
                  border: 0,
                  borderTop: i > 0 ? "1px solid var(--color-border)" : undefined,
                  background: "transparent",
                  color: item.destructive ? "var(--color-destructive)" : "var(--color-foreground)",
                  fontSize: 15,
                  cursor: "pointer",
                }}
              >
                <span>{item.title}</span>
                {item.icon && renderGlyph(item.icon, 17, item.destructive ? "var(--color-destructive)" : "var(--color-text-secondary)")}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export const Link = Object.assign(LinkImpl, {
  Trigger: Object.assign(({ children }: any) => <>{children}</>, { __linkRole: "trigger" }),
  Menu: Object.assign(({ children }: any) => <>{children}</>, { __linkRole: "menu" }),
  MenuAction: Object.assign(({ children }: any) => <>{children}</>, { __linkRole: "action" }),
});
