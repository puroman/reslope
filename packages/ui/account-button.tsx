import type { BrowserAccount } from "@reslope/contracts/browser";
import { ChevronDown, LogIn, LogOut, Repeat, Settings, ShieldCheck, User2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText } from "./account/classes";
import { switchAccount } from "./account/switch-account";
import { cn } from "./cn";
import { Button, ButtonLink } from "./design/button";
import { touchArea } from "./design/control-classes";
import { overlaySurface, smallText } from "./design/overlay";
import { Pressable } from "./design/pressable";
import { useUi, type UiLink } from "./runtime";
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

type ExitProps = { pending: boolean; leave: (switchAccount: boolean) => void; close(): void };
function SwitchAccount({ pending, leave, close }: ExitProps) {
  const { t, path } = useUi();
  return <Button variant="menu" role="menuitem" className={menuRow} disabled={pending} onClick={() => switchAccount({ leave, close, path })}><Repeat size={14} /> {t("Switch account")}</Button>;
}
function SignOut({ pending, leave }: ExitProps) {
  const { t } = useUi();
  return <Button variant="menu" role="menuitem" className={menuRow} disabled={pending} onClick={() => leave(false)}><LogOut size={14} /> {t("Sign out")}</Button>;
}

/* The slot of the account picture. The loading state has the same size, so the bar never shifts. */
const slot = "auth-slot relative inline-flex min-h-8 flex-none items-center justify-end sm:min-h-7";
const pictureSlot = "min-w-8 sm:min-w-7";
const picture = "size-7 rounded-full sm:size-6";

/* The menu opens over a glass bar, where a second blur does nothing, so its surface is solid. */
const menu = cn("auth-menu", overlaySurface,
  "absolute end-0 top-[calc(100%+8px)] z-(--layer-popover) w-[min(15rem,calc(100vw-1.5rem))] bg-popover p-1 text-start [backdrop-filter:none] sm:w-[min(12.5rem,calc(100vw-1.5rem))]",
  "transition-[opacity,translate] duration-(--duration-fast) ease-(--ease-out) starting:translate-y-2 starting:opacity-0");
const menuRow = "[&>svg]:text-muted-foreground";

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
  const { user, loading, error, oidcEnabled, localOwner, isAdmin } = account;
  const avatar = variant === "avatar";
  const { trigger, container, open, toggle, close } = useAccountMenu();
  const [exit, setExit] = useState<"idle" | "pending" | "failed">("idle");

  function signIn() {
    const label = t("Sign in / Sign up");
    const link = <span className="account-trigger inline-flex items-center">
      <ButtonLink href={loginHref()} variant={avatar ? "primary" : "secondary"} size={avatar ? "sm" : "md"} aria-label={label}>
        <LogIn aria-hidden="true" size={16} /> <span className={cn(avatar && "max-sm:in-[.site-header]:hidden")}>{label}</span>
      </ButtonLink>
    </span>;
    return avatar ? <span className={slot}>{link}</span> : link;
  }

  if (loading) {
    if (!avatar) return null;
    if (configured && path === "/" && !hasSessionHint) return signIn();
    return <span role="status" aria-label={t("Checking account")} className={cn(slot, pictureSlot, "is-loading")}>
      <span className={cn(picture, "bg-(--color-bg-active) motion-safe:animate-pulse")} />
    </span>;
  }
  if (!user && error) return <span className="flex items-center gap-2 text-sm/5">
    <span role="alert" className="max-sm:sr-only">{t("Could not check your account.")}</span><Button size="sm" onClick={() => refreshAuth()}>{t("Try again")}</Button>
  </span>;
  if (!configured && !oidcEnabled && !localOwner) return avatar ? <span aria-hidden="true" className="auth-slot" /> : null;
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
  const exits: ExitProps = { pending: exit === "pending", leave: switchAccount => void leave(switchAccount), close };
  const item = (href: string, Icon: typeof Settings, label: string) =>
    <ButtonLink variant="menu" component={Link} role="menuitem" href={href} onClick={close} className={menuRow}><Icon size={14} /> {label}</ButtonLink>;
  const triggerProps = { ref: trigger, onClick: toggle, title: user.email ?? undefined, "aria-expanded": open, "aria-haspopup": "menu" } as const;

  const control = <div ref={container} className="account-trigger relative inline-flex items-center">
    {avatar
      ? <Pressable {...triggerProps} aria-label={name}
        className={cn("avatar", touchArea, picture, "relative grid place-items-center bg-(--color-bg-active) text-[13px]/[18px] font-medium text-foreground sm:text-xs/4")}>
        <UserAvatar src={user.avatarUrl} name={name} />
      </Pressable>
      : <Button {...triggerProps}><User2 size={14} /> {name} <ChevronDown aria-hidden="true" size={14} /></Button>}
    {open && <div role="menu" className={menu}>
      <div className="px-2 py-1.5">
        <p className="m-0 truncate font-medium" title={name}>{name}</p>
        {user.email && user.email !== name && <p title={user.email} className={cn(smallText, "m-0 truncate text-(--color-text-secondary)")}>{user.email}</p>}
      </div>
      {item("/account", Settings, t("Settings"))}
      {isAdmin && item("/admin", ShieldCheck, t("Administration"))}
      {!localOwner && <>
        <SwitchAccount {...exits} />
        {exit === "failed" && <p role="alert" className={cn(errorText, "px-2 py-1")}>{t("Could not sign out. Try again.")}</p>}
        <SignOut {...exits} />
      </>}
    </div>}
  </div>;
  return avatar ? <span className={cn(slot, pictureSlot)}>{control}</span> : control;
}
