import "./account/account-button.css";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { Bell, ChevronDown, LayoutGrid, LogIn, LogOut, ShieldCheck, User2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Pressable } from "./design/pressable";
import { useUi, type UiLink } from "./runtime";
import { ThemeMenuChoices } from "./theme";
import UserAvatar from "./user-avatar";

export type AccountLink = UiLink;
type Props = {
  account: BrowserAccount & { loading?: boolean; error?: boolean };
  variant?: "avatar" | "button";
  path: string;
  configured: boolean;
  hasSessionHint: boolean;
  Link: AccountLink;
  loginHref(returnTo?: string, switchAccount?: boolean): string;
  logoutAuth(): Promise<void>;
  refreshAuth(): void;
};

function useAccountMenu() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: MouseEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("mousedown", dismiss);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);
  return { open, trigger, container, close: () => setOpen(false), toggle: () => setOpen(value => !value) };
}

export default function AccountButton({ account, variant, configured, path, hasSessionHint, loginHref, logoutAuth, refreshAuth, Link }: Props) {
  const { t, path: mounted } = useUi();
  const { user, loading, error, oidcEnabled, isAdmin } = account;
  const avatar = variant === "avatar";
  const { trigger, container, open, toggle, close } = useAccountMenu();
  const [exit, setExit] = useState<"idle" | "pending" | "failed">("idle");

  function signIn() {
    const label = t("Sign in / Sign up");
    const link = <span className="account-trigger auth-signin">
      <a href={loginHref()} className={avatar ? "primary nav-signin" : "account-button"} aria-label={label}>
        <LogIn aria-hidden="true" size={16} /> <span className="auth-signin-label">{label}</span>
      </a>
    </span>;
    return avatar ? <span className="auth-slot is-ready is-signed-out">{link}</span> : link;
  }

  if (loading) {
    if (!avatar) return null;
    if (configured && path === "/" && !hasSessionHint) return signIn();
    return <span role="status" aria-label={t("Checking account")} className="auth-slot is-loading"><span className="auth-placeholder" /></span>;
  }
  if (!user && error) return <Pressable className="account-button" onClick={() => refreshAuth()}>{t("Retry account check")}</Pressable>;
  if (!configured && !oidcEnabled) return avatar ? <span aria-hidden="true" className="auth-slot is-empty" /> : null;
  if (!user) return signIn();

  async function leave(switchAccount: boolean) {
    const login = switchAccount ? loginHref(undefined, true) : undefined;
    setExit("pending");
    try {
      await logoutAuth();
      window.location.replace(login ?? new URL(mounted("/"), window.location.origin).href);
    } catch {
      setExit("failed");
    }
  }

  const name = user.displayName || user.email || t("Me");
  const item = (href: string, Icon: LucideIcon, label: string) =>
    <Link role="menuitem" href={href} onClick={close} className="auth-menu-item"><Icon size={14} /> {label}</Link>;
  const action = (switchAccount: boolean, Icon: LucideIcon, label: string) =>
    <Pressable role="menuitem" className="auth-menu-item" disabled={exit === "pending"} onClick={() => void leave(switchAccount)}>
      <Icon size={14} /> {label}
    </Pressable>;

  const control = <div ref={container} className="account-trigger">
    <Pressable ref={trigger} className={avatar ? "avatar" : "account-button"} onClick={toggle}
      title={user.email ?? undefined} aria-expanded={open} aria-haspopup="menu" aria-label={avatar ? name : undefined}>
      {avatar ? <UserAvatar src={user.avatarUrl} name={name} /> : <><User2 size={14} /> {name} <ChevronDown aria-hidden="true" size={14} /></>}
    </Pressable>
    {open && <div role="menu" className="auth-menu">
      {user.email && <p title={user.email} className="auth-menu-id">{user.email}</p>}
      {item("/?scope=owned", LayoutGrid, t("My sites"))}
      {item("/account", User2, t("Account"))}
      {item("/me/sharing", User2, t("Sharing preferences"))}
      {item("/notifications", Bell, t("Notification center"))}
      {isAdmin && item("/admin", ShieldCheck, t("Admin"))}
      <div className="auth-theme-row"><ThemeMenuChoices /></div>
      <hr className="hairline" />
      {action(true, User2, t("Switch account"))}
      {exit === "failed" && <p role="alert">{t("Could not sign out. Please try again.")}</p>}
      {action(false, LogOut, t("Sign out"))}
    </div>}
  </div>;
  return avatar ? <span className="auth-slot is-ready is-user">{control}</span> : control;
}
