import { useEffect, useEffectEvent, useState } from "react";
import { flushSync } from "react-dom";
import { useRevalidator } from "react-router";
import { LockKeyhole, WifiOff } from "lucide-react";
import { Button, Dialog, FocusCard } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { watchAccount } from "./account-watch";
import { focusStack } from "./focus-classes";
import type { ShellPage } from "./presentation";
import { ArtifactPage } from "./reader";
import { ShortcutPreview } from "./shortcut-editor";
import { iconQuery, type ShortcutIcon } from "./shortcut-icons";
import { SignInButton } from "./sign-in-button";

type Launch = Extract<ShellPage, { page: "launch" }>;
type Prompt = Event & { prompt: () => Promise<{ outcome: "accepted" | "dismissed" }> };

function instructions({ userAgent, maxTouchPoints }: Navigator, t: ReturnType<typeof useUi>["t"]) {
  if (/iPhone|iPad|iPod/.test(userAgent) || /Macintosh/.test(userAgent) && maxTouchPoints > 1) {
    return t("In Safari, tap Share, then Add to Home Screen. Choose Open as Web App if offered.");
  }
  if (/Android/.test(userAgent)) return t("In Chrome, open the menu and choose Add to Home screen. Choose Install or Create shortcut if offered.");
  if (/Edg\//.test(userAgent)) return t("In Edge, open Settings and more, then More tools, Apps and Install this site as an app.");
  if (/Chrome\//.test(userAgent)) return t("In Chrome, choose Cast, save, and share, then Create shortcut. You can also use Install if offered.");
  if (/Safari\//.test(userAgent)) return t("In Safari on macOS Sonoma or later, choose File, then Add to Dock.");
  return t("If your browser offers Install or Create shortcut, choose it from the menu.");
}

function Install({ name, icon, prompt, close }: { name: string; icon: ShortcutIcon; prompt?: Prompt; close: () => void }) {
  const { t } = useUi();
  const [message, setMessage] = useState("");
  async function install(event: Prompt) {
    try {
      const { outcome } = await event.prompt();
      if (outcome === "dismissed") close();
      else setMessage(t("Request accepted. Check your device for the shortcut."));
    } catch {
      setMessage(t("This browser could not start installation. Use its menu instead."));
    }
  }
  return <Dialog open title={t("Finish in your browser")} onOpenChange={open => { if (!open) close(); }}
    footer={<>
      <Button onClick={close}>{t("Close")}</Button>
      {prompt && !message && <Button variant="primary" onClick={() => void install(prompt)}>{t("Install")}</Button>}
    </>}>
    <ShortcutPreview icon={icon} title={name} />
    {message && <div role="status">{message}</div>}
    <div>{instructions(navigator, t)}</div>
    {name !== "Reslope" && <span>{t("If you can rename the shortcut, enter the name shown above. The browser may keep its own icon.")}</span>}
    <div className="text-sm text-muted-foreground">{t("If installation is unavailable, bookmark this page. To remove a shortcut, delete the icon or uninstall the web app. Your artifact stays in the library.")}</div>
  </Dialog>;
}

export function LaunchPage({ page: { result, address, icon }, basename }: { page: Launch; basename: string }) {
  const { t } = useUi();
  const { revalidate } = useRevalidator();
  const [name, setName] = useState(() => {
    if (import.meta.env.VITE_DESKTOP || typeof location === "undefined" || location.hash !== "#install") return;
    try { return sessionStorage.getItem("reslope:install:" + location.origin + address + iconQuery(icon)) || "Reslope"; }
    catch { return "Reslope"; }
  });
  const [prompt, setPrompt] = useState<Prompt>();
  const [blocked, block] = useState<string | null>();
  // A restored page must not briefly show the previous account while checking the next.
  const hide = useEffectEvent(() => block(result.state === "ready" ? result.readerBinding : undefined));
  const refresh = useEffectEvent(() => {
    if (document.hidden) return;
    void revalidate();
  });
  useEffect(() => {
    // Discard the one-time setup hint before a preview or sign-in can inherit the fragment.
    if (location.hash === "#install") history.replaceState(history.state, "", address + iconQuery(icon));
    try { sessionStorage.removeItem("reslope:install:" + location.origin + address + iconQuery(icon)); }
    catch { /* Private browsing may disable storage. */ }
    const scope = (basename === "/" ? "" : basename) + "/launch/";
    if (!import.meta.env.VITE_DESKTOP && "serviceWorker" in navigator) void navigator.serviceWorker.register(scope + "offline.js", { scope }).catch(() => {});
    function offered(event: Event) {
      if (location.pathname !== address || !event.isTrusted) return;
      event.preventDefault();
      setPrompt(event as Prompt);
    }
    // Remove the iframe and setup dialog before a back/forward cache snapshot.
    // Even an outstanding response must not mount another frame while hidden.
    let suspended = false;
    const hidePage = () => {
      suspended = true;
      flushSync(() => block(null));
    };
    const resume = () => {
      if (document.hidden) return hidePage();
      suspended = false;
      flushSync(() => hide());
      refresh();
    };
    const visibilityChanged = () => {
      // A new desktop reader can finish both access checks behind the shell.
      // Recheck on its first reveal without restarting an already running app.
      // A real hide or account change still discards the previous frame.
      if (import.meta.env.VITE_DESKTOP && !document.hidden && !suspended) refresh();
      else resume();
    };
    const stop = watchAccount(certain => { if (certain || suspended) resume(); else refresh(); });
    if (!import.meta.env.VITE_DESKTOP) window.addEventListener("beforeinstallprompt", offered);
    window.addEventListener("pagehide", hidePage);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", visibilityChanged);
    if (!import.meta.env.VITE_DESKTOP) refresh();
    return () => {
      stop();
      window.removeEventListener("beforeinstallprompt", offered);
      window.removeEventListener("pagehide", hidePage);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [address, basename, icon]);
  if (blocked === null || result.state === "checking" || result.state === "ready" && blocked === result.readerBinding) {
    return <p role="status" className="fixed inset-0 grid animate-late place-items-center text-sm text-muted-foreground">{t("Checking access…")}</p>;
  }
  if (result.state === "ready") return <>
    <ArtifactPage artifact={result.artifact} readerBinding={result.readerBinding} />
    {name && <Install name={name} icon={icon} prompt={prompt} close={() => setName(undefined)} />}
  </>;
  const offline = result.state === "offline";
  return <FocusCard title={offline ? t("Could not connect") : t("Can’t open this shortcut")}
    glyph={offline ? <WifiOff size={20} /> : <LockKeyhole size={20} />}
    description={offline ? t("Reconnect to check access, then try again.") : t("Use the original server and account. The artifact may have been removed or access may have changed.")}>
    <div className={focusStack}>
      {result.state === "denied" && result.canSignIn && <SignInButton another={result.signedIn} returnTo={address + iconQuery(icon)} basename={basename} t={t} variant="primary" />}
      <Button onClick={() => void revalidate()}>{t("Try again")}</Button>
    </div>
  </FocusCard>;
}
