import { segment, segments } from "./account/classes";
import { cn } from "./cn";
import { Button } from "./design/button";
import { Pressable } from "./design/pressable";
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import browserColors from "./design/browser-colors.json" with { type: "json" };
import { useUi } from "./runtime";
export const INITIAL_THEME_COLOR = browserColors.themeLight;
export const MINIMAL_STATUS_COLOR = browserColors.previewLight;
export const MINIMAL_STATUS_DARK = browserColors.previewDark;
import { Tooltip } from "./design/tooltip-primitive";

export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_KEY = "reslope:theme";

export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(THEME_KEY)};var m=localStorage.getItem(k);var d=m==="dark"||(m!=="light"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=d?"dark":"light";document.documentElement.dataset.theme=r;document.documentElement.style.colorScheme=r;var minimal=/[?&]mobile=minimal(?:&|$)/.test(location.search);var color=minimal?${JSON.stringify(MINIMAL_STATUS_COLOR)}:(d?${JSON.stringify(browserColors.themeDark)}:${JSON.stringify(browserColors.themeLight)});document.querySelectorAll('meta[name="theme-color"]').forEach(function(meta){meta.setAttribute("content",color);});}catch(e){}})();`;

interface ThemeContextValue {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  cycle: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "system",
  resolved: "light",
  setMode: () => {},
  cycle: () => {},
});

function readStoredMode(): ThemeMode {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    // Storage unavailable.
  }
  return "system";
}

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches);
}

function applyResolved(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  const pinned = document.documentElement.dataset.canvasColor;
  const minimal = new URLSearchParams(window.location.search).get("mobile") === "minimal";
  const color = pinned || (minimal ? MINIMAL_STATUS_COLOR : resolved === "dark" ? browserColors.themeDark : browserColors.themeLight);
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", color));
}

const modeListeners = new Set<() => void>();

function subscribeMode(listener: () => void) {
  modeListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    modeListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function subscribeSystem(listener: () => void) {
  const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
  if (!mq) return () => {};
  mq.addEventListener("change", listener);
  return () => mq.removeEventListener("change", listener);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore<ThemeMode>(subscribeMode, readStoredMode, () => "system");
  const systemDark = useSyncExternalStore(subscribeSystem, systemPrefersDark, () => false);

  const resolved: ResolvedTheme = mode === "system" ? (systemDark ? "dark" : "light") : mode;

  useEffect(() => {
    applyResolved(resolved);
  }, [resolved]);

  const setMode = useCallback((next: ThemeMode) => {
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage unavailable.
    }
    modeListeners.forEach((listener) => listener());
  }, []);

  const cycle = useCallback(() => {
    setMode(resolved === "dark" ? "light" : "dark");
  }, [resolved, setMode]);

  const value = useMemo(() => ({ mode, resolved, setMode, cycle }), [mode, resolved, setMode, cycle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeToggle() {
  const { t } = useUi();
  const { mode, resolved, cycle } = useTheme();
  const label = resolved === "dark" ? t("Switch to light theme") : t("Switch to dark theme");
  return (
    <Tooltip label={label}>
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        // On a phone the account menu has the theme.
        className="theme-toggle max-sm:[.site-header:has(.avatar)_&]:hidden"
        aria-label={label}
        onClick={cycle}
      >
        {mode === "system" ? (
          resolved === "dark" ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />
        ) : resolved === "dark" ? (
          <Moon size={16} aria-hidden="true" />
        ) : (
          <Sun size={16} aria-hidden="true" />
        )}
      </Button>
    </Tooltip>
  );
}

export function ThemeMenuChoices({ onPicked }: { onPicked?: () => void }) {
  const { t } = useUi();
  const { mode, setMode } = useTheme();
  const options: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
    { id: "light", label: t("Light"), icon: Sun },
    { id: "dark", label: t("Dark"), icon: Moon },
    { id: "system", label: t("System"), icon: Monitor },
  ];
  return (
    <div className={cn(segments, "grid grid-flow-col gap-0.5")} role="group" aria-label={t("Theme")}>
      {options.map(({ id, label, icon: Icon }) => (
        <Pressable
          key={id}
          type="button"
          className={cn(segment, "px-1")}
          aria-pressed={mode === id}
          onClick={() => {
            setMode(id);
            onPicked?.();
          }}
        >
          <Icon size={14} aria-hidden="true" />
          <span>{label}</span>
        </Pressable>
      ))}
    </div>
  );
}
