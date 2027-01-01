import "./phone.css";
import "../../../apps/web/src/fonts.css";
import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ChevronLeft, Signal, Wifi, BatteryFull } from "lucide-react";
import { DataProvider } from "../../../apps/mobile/src/data";
import { isDark } from "../../../apps/mobile/src/parts/contrast";
import { DrawerHost } from "../../../apps/mobile/src/parts/drawer";
import { ShortcutProvider } from "../../../apps/mobile/src/parts/shortcut-provider";
import { Library } from "../../../apps/mobile/src/screens/library";
import { ArtifactPage } from "../../../apps/mobile/src/screens/artifact";
import { CollectionEdit } from "../../../apps/mobile/src/screens/collection-edit";
import { reloadFeeds } from "../../../apps/mobile/src/screens/feed";
import { FolderPage } from "../../../apps/mobile/src/screens/folder";
import { Mail } from "../../../apps/mobile/src/screens/mail";
import { Notifications } from "../../../apps/mobile/src/screens/notifications";
import { Offline } from "../../../apps/mobile/src/screens/offline";
import { Settings } from "../../../apps/mobile/src/screens/settings";
import { Account } from "../../../apps/mobile/src/screens/account";
import { TemplatePage } from "../../../apps/mobile/src/screens/templates";
import { SignIn } from "../../../apps/mobile/src/screens/sign-in";
import { LicenseList, License } from "../../../apps/mobile/src/screens/licenses";
import { Platform } from "./shims/react-native";
import {
  createMobileRouter,
  DarkTheme,
  DefaultTheme,
  RouteParamsCtx,
  router,
  ScreenChromeCtx,
  subscribeMobileRouter,
  ThemeProvider,
  type ScreenChromeState,
  useClock,
} from "./shims/expo-router";
import { useMockMobileData } from "./data";
import { INITIAL_ARTIFACTS } from "../shared/fixtures";

declare const __MOBILE_PLATFORM__: "ios" | "android";
const platform: "ios" | "android" = typeof __MOBILE_PLATFORM__ !== "undefined" ? __MOBILE_PLATFORM__ : "ios";
const qs = new URLSearchParams(window.location.search);
const initialTheme = qs.get("theme") === "dark" ? "dark" : "light";
const initialScreen = qs.get("screen") || "/";

function routeEntriesForPath(to: string) {
  const clean = to.trim();
  const artifactMatch = /^\/s\/([^/?#]+)/.exec(clean);
  if (artifactMatch) {
    const slug = decodeURIComponent(artifactMatch[1]);
    const art = INITIAL_ARTIFACTS.find(a => a.slug === slug);
    if (art) {
      return [
        { pathname: "/", params: {} },
        { pathname: "/artifact/[slug]", params: { slug: art.slug, title: art.title, kind: art.kind } },
      ];
    }
  }
  if (clean === "/#templates" || clean === "/templates") {
    return [
      { pathname: "/", params: {} },
      { pathname: "/templates", params: {} },
    ];
  }
  return [{ pathname: "/", params: {} }];
}

document.documentElement.dataset.platform = platform;
document.documentElement.dataset.theme = initialTheme;

const initialPath = qs.get("path");
const store = createMobileRouter({ pathname: initialScreen, params: {} });
if (initialPath && initialPath !== "/") store.resetTo(routeEntriesForPath(initialPath));

function PhoneStatusBar({ dark: theme }: { dark: boolean }) {
  const clock = useClock(), dark = clock ? clock === "light" : theme;
  const ink = `var(--color-${dark ? "paper" : "on-light"})`;
  if (platform === "ios") {
    return (
      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          height: 48,
          zIndex: 45,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 24px",
          color: ink,
          pointerEvents: "none",
          fontSize: 14,
          fontWeight: 600,
        }}
      >
        <span>9:41</span>
        <div style={{ width: 108, height: 28, borderRadius: 99, background: "var(--color-ink)", position: "absolute", left: "50%", top: 10, transform: "translateX(-50%)" }} />
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <Signal size={14} strokeWidth={2.2} />
          <Wifi size={14} strokeWidth={2.2} />
          <BatteryFull size={16} strokeWidth={2.2} />
        </span>
      </div>
    );
  }
  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: 30,
        zIndex: 45,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "0 18px",
        color: ink,
        pointerEvents: "none",
        fontSize: 12,
        fontWeight: 500,
      }}
    >
      <span>9:41</span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
        <Wifi size={13} strokeWidth={2} />
        <Signal size={13} strokeWidth={2} />
        <BatteryFull size={14} strokeWidth={2} />
      </span>
    </div>
  );
}

function PhoneHeaderBar({
  chrome,
  canGoBack,
  onLeftSlot,
  onRightSlot,
}: {
  chrome: ScreenChromeState;
  canGoBack: boolean;
  onLeftSlot: (el: HTMLDivElement | null) => void;
  onRightSlot: (el: HTMLDivElement | null) => void;
}) {
  const isIos = Platform.OS === "ios";
  return (
    <header
      style={{
        display: chrome.headerShown ? "flex" : "none",
        position: isIos && !chrome.solid ? "fixed" : "relative",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 40,
        paddingTop: isIos ? 48 : 30,
        height: isIos ? 96 : 86,
        paddingLeft: isIos ? 14 : 8,
        paddingRight: isIos ? 14 : 8,
        alignItems: "center",
        gap: 8,
        borderBottom: chrome.solid ? "1px solid var(--bar-line, var(--color-border))" : undefined,
        ...(chrome.ink && { "--bar-line": `color-mix(in oklch, ${chrome.ink} 14%, transparent)`, "--bar-glass": chrome.back && isDark(chrome.back) ? "color-mix(in srgb, var(--color-paper) 10%, transparent)" : "color-mix(in srgb, var(--color-paper) 60%, transparent)" }),
        background: isIos && !chrome.solid
          ? "linear-gradient(to bottom, var(--color-background) 70%, transparent 100%)"
          : chrome.back ?? "var(--color-background)",
        color: chrome.ink ?? "var(--color-foreground)",
        flexShrink: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: isIos ? 44 : 0 }}>
        <div ref={onLeftSlot} style={{ display: "contents" }} />
        {!chrome.hasLeftSlot && canGoBack && (
          <button
            type="button"
            aria-label="Back"
            onClick={() => router.back()}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: isIos ? 38 : 44,
              height: isIos ? 38 : 44,
              borderRadius: 999,
              border: isIos ? "1px solid var(--bar-line, var(--color-border))" : 0,
              background: isIos ? "var(--bar-glass, color-mix(in oklch, var(--color-card) 82%, transparent))" : "transparent",
              backdropFilter: isIos ? "blur(14px)" : undefined,
              color: "inherit",
              cursor: "pointer",
            }}
          >
            {isIos ? <ChevronLeft size={21} /> : <ArrowLeft size={22} />}
          </button>
        )}
      </div>
      <div
        style={{
          flex: 1,
          minWidth: 0,
          textAlign: isIos ? "center" : "left",
          fontSize: isIos ? 17 : 21,
          fontWeight: isIos ? 600 : 500,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          paddingLeft: !isIos && !canGoBack && !chrome.hasLeftSlot ? 8 : 0,
        }}
      >
        {chrome.title}
      </div>
      <div ref={onRightSlot} style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, minWidth: isIos ? 44 : 0 }} />
    </header>
  );
}

function ScreenShell({
  canGoBack,
  children,
}: {
  canGoBack: boolean;
  children: React.ReactNode;
}) {
  const [chrome, setChrome] = useState<ScreenChromeState>({ headerShown: false, title: "", hasLeftSlot: false });
  const [leftSlot, setLeftSlot] = useState<HTMLDivElement | null>(null);
  const [rightSlot, setRightSlot] = useState<HTMLDivElement | null>(null);

  const updateChrome = useCallback((patch: Partial<ScreenChromeState>) => {
    setChrome(prev => {
      const next = { ...prev, ...patch };
      if (prev.headerShown === next.headerShown && prev.title === next.title && prev.hasLeftSlot === next.hasLeftSlot && prev.solid === next.solid && prev.back === next.back && prev.ink === next.ink) {
        return prev;
      }
      return next;
    });
  }, []);

  return (
    <ScreenChromeCtx.Provider value={{ chrome, update: updateChrome, canGoBack, leftSlot, rightSlot }}>
      <div style={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <PhoneHeaderBar chrome={chrome} canGoBack={canGoBack} onLeftSlot={setLeftSlot} onRightSlot={setRightSlot} />
        <div style={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {children}
        </div>
      </div>
    </ScreenChromeCtx.Provider>
  );
}

function MobileApp() {
  const { data, setAppearance } = useMockMobileData(initialTheme);
  const stack = useSyncExternalStore(subscribeMobileRouter, () => store.stack);
  const top = stack[stack.length - 1] ?? { pathname: "/", params: {} };
  const routeKey = `${top.pathname}?${JSON.stringify(top.params)}`;

  useEffect(() => {
    window.parent.postMessage({ type: "site:ready" }, "*");
  }, []);

  useEffect(() => {
    const onMsg = (event: MessageEvent) => {
      const msg = event.data;
      if (msg?.type === "site:theme" && (msg.theme === "light" || msg.theme === "dark")) {
        setAppearance(msg.theme);
      }
      if (msg?.type === "site:navigate" && typeof msg.to === "string") {
        store.resetTo(routeEntriesForPath(msg.to));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [setAppearance]);

  const current = data.accounts.current ?? data.accounts.libraries[0];
  const dark = document.documentElement.dataset.theme === "dark";

  const renderScreen = () => {
    const p = top.pathname;
    if (p === "/welcome") return <SignIn />;
    if (p === "/add-server") {
      return <SignIn adding={{ onCancel: () => router.back(), onSignedIn: () => router.dismissTo("/") }} />;
    }
    if (p === "/settings") {
      return (
        <Settings
          onAccount={id => router.push({ pathname: "/account/[id]", params: { id } })}
          onAddServer={() => router.push("/add-server")}
          onLicenses={() => router.push("/licenses")}
        />
      );
    }
    if (p === "/licenses") {
      return <LicenseList onPart={name => router.push({ pathname: "/licenses/[name]", params: { name } })} />;
    }
    if (p === "/licenses/[name]") {
      return <License name={top.params.name ?? "react"} />;
    }
    if (p === "/account/[id]") {
      const lib = data.accounts.libraries.find(l => l.id === top.params.id) ?? current;
      return <Account library={lib} onSignedOut={() => router.dismissTo("/")} />;
    }
    if (p === "/notifications") {
      return (
        <Notifications
          onLibrary={id => { data.openLibrary(id); router.dismissTo("/"); }}
          onOpen={({ library, notice }) => router.push({ pathname: "/mail", params: { library: library.id, notice: JSON.stringify(notice) } })}
        />
      );
    }
    if (p === "/mail") {
      return (
        <Mail
          key={top.params.notice}
          library={data.accounts.libraries.find(l => l.id === top.params.library) ?? current}
          notice={JSON.parse(top.params.notice ?? "{}")}
          onOpen={target => router.push({
            pathname: "/artifact/[slug]",
            params: { slug: target.slug, title: target.title, version: target.version, thread: target.thread, message: target.message },
          })}
        />
      );
    }
    if (p === "/offline") {
      return (
        <Offline
          onOpen={(_lib, copy) => router.push({
            pathname: "/artifact/[slug]",
            params: { slug: copy.slug, title: copy.title, kind: copy.kind, copy: "1" },
          })}
        />
      );
    }
    if (p === "/templates") {
      return (
        <TemplatePage
          library={current}
          slug={top.params.slug}
          id={top.params.id}
          workspace={top.params.workspace}
          select={(id, workspace) => router.push({ pathname: "/templates", params: { id, workspace } })}
          close={() => router.back()}
          created={(copy, kind) => router.push({ pathname: "/artifact/[slug]", params: { slug: copy.slug, title: copy.title, kind } })}
        />
      );
    }
    if (p === "/collection") {
      const { id = "", name = "", tags } = top.params;
      return <CollectionEdit library={current} folder={{ id, name, tags: tags ? tags.split(",") : [] }} done={() => { reloadFeeds(); router.back(); }} />;
    }
    if (p === "/folder/[id]") {
      return (
        <FolderPage
          library={current}
          folder={{ id: top.params.id ?? "fld_design", name: top.params.name ?? "Product Design" }}
          {...{ narrowed: top.params.filter && JSON.parse(top.params.filter) }}
          onBack={() => router.back()}
          onOffline={() => router.push("/offline")}
          onTemplate={slug => router.push({ pathname: "/templates", params: { slug } })}
          onEdit={({ id, name, tags = [] }) => router.push({ pathname: "/collection", params: { id, name, tags: tags.join() } })}
        />
      );
    }
    if (p === "/artifact/[slug]") {
      return (
        <ArtifactPage
          key={`${top.params.slug}-${top.params.version ?? ""}`}
          library={current}
          slug={top.params.slug ?? "q4-design-review"}
          title={top.params.title ?? "Q4 Navigation & Sidebar Review"}
          kind={top.params.kind ?? "folder"}
          version={top.params.version}
          copyFirst={top.params.copy === "1"}
          goal={top.params.thread ? { thread: top.params.thread, message: top.params.message ?? "", onThere() {}, onGone() {} } : undefined}
          onCopies={() => router.push("/offline")}
          onBack={() => router.dismissTo("/")}
          onLeave={() => router.back()}
        />
      );
    }
    return (
      <Library
        key={`${current.id}-${top.params.collections ?? ""}`}
        library={current}
        initialCollections={top.params.collections === "1"}
        onAccount={() => router.push({ pathname: "/account/[id]", params: { id: current.id } })}
        onAddServer={() => router.push("/add-server")}
        onSettings={() => router.push("/settings")}
        onNotifications={() => router.push("/notifications")}
        onTemplates={slug => router.push({ pathname: "/templates", params: slug ? { slug } : {} })}
        onTemplate={({ id, workspace }) => router.push({ pathname: "/templates", params: { id, workspace } })}
        onFolder={(f: { id: string; name: string }, filter?: object) => router.push({ pathname: "/folder/[id]", params: { id: f.id, name: f.name, ...(filter && { filter: JSON.stringify(filter) }) } })}
        onOffline={() => router.push("/offline")}
        onCopy={c => router.push({ pathname: "/artifact/[slug]", params: { slug: c.slug, title: c.title, kind: c.kind, copy: "1" } })}
      />
    );
  };

  return (
    <ThemeProvider value={dark ? DarkTheme : DefaultTheme}>
      <DataProvider value={data}>
        <RouteParamsCtx.Provider value={top.params}>
          <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--color-background)" }}>
            <PhoneStatusBar dark={dark} />
            <ShortcutProvider submit={async () => platform === "ios" ? { registered: "Reslope" } : "requested"}><DrawerHost>
              <ScreenShell key={routeKey} canGoBack={stack.length > 1}>
                {renderScreen()}
              </ScreenShell>
            </DrawerHost></ShortcutProvider>
            {/* Home indicator bar */}
            <div style={{ position: "fixed", bottom: 6, left: "50%", transform: "translateX(-50%)", width: platform === "ios" ? 132 : 96, height: 4, borderRadius: 99, background: `color-mix(in srgb, var(--color-foreground) ${dark ? 28 : 22}%, transparent)`, pointerEvents: "none", zIndex: 70 }} />
          </div>
        </RouteParamsCtx.Provider>
      </DataProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById("app")!).render(<MobileApp />);
