import type { BrowserAccount } from "@reslope/contracts/browser";
import { ChevronDown, Ellipsis, LogIn, LogOut, Repeat, Settings, User2 } from "lucide-react";
import { useState } from "react";
import { errorText } from "./account/classes";
import { signOut, switchAccount } from "./account/switch-account";
import { cn } from "./cn";
import { Button, ButtonLink } from "./design/button";
import { touchArea } from "./design/control-classes";
import { Menu, MenuItem, MenuLinkItem } from "./design/menu";
import { smallText } from "./design/overlay";
import { Pressable } from "./design/pressable";
import { useUi, type UiLink } from "./runtime";
import UserAvatar from "./user-avatar";

export type AccountLink = UiLink;
type Props = {
  account: BrowserAccount & { loading?: boolean; error?: boolean };
  /** "more" is the "…" beside a name that is already on the screen. */
  variant?: "avatar" | "button" | "more";
  path: string;
  configured: boolean;
  hasSessionHint: boolean;
  Link: AccountLink;
  loginHref(returnTo?: string, switchAccount?: boolean): string;
  logoutAuth(): Promise<void>;
  refreshAuth(): void;
};

/* The slot of the account picture. The loading state has the same size, so the bar never shifts. */
const slot = "auth-slot relative inline-flex min-h-8 flex-none items-center justify-end sm:min-h-7";
const pictureSlot = "min-w-8 sm:min-w-7";
const picture = "size-7 rounded-full sm:size-6";

export default function AccountButton({ account, variant, configured, path, hasSessionHint, loginHref, logoutAuth, refreshAuth, Link }: Props) {
  const { t, path: mounted } = useUi();
  const { user, loading, error, oidcEnabled, localOwner } = account;
  const avatar = variant === "avatar";
  const [open, setOpen] = useState(false);
  const [exit, setExit] = useState<"idle" | "pending" | "failed">("idle");

  function signIn() {
    const label = t("Sign in or sign up");
    const link = <span className="account-trigger inline-flex items-center">
      <ButtonLink href={loginHref()} variant={avatar ? "primary" : "secondary"} size={avatar ? "sm" : "md"} aria-label={label}>
        <LogIn aria-hidden="true" size={16} />
        {/* A phone 320px wide has no room for all of it beside the name of the place. */}
        <span className="max-[22.4375rem]:hidden">{label}</span><span className="min-[22.4375rem]:hidden">{t("Sign in")}</span>
      </ButtonLink>
    </span>;
    return avatar ? <span className={slot}>{link}</span> : link;
  }

  if (variant === "more" && !user) return null;
  if (loading) {
    if (!avatar) return null;
    if (configured && path === "/" && !hasSessionHint) return signIn();
    return <span role="status" aria-label={t("Checking account")} className={cn(slot, pictureSlot, "is-loading")}>
      <span className={cn(picture, "bg-(--color-bg-active) motion-safe:animate-pulse")} />
    </span>;
  }
  if (!user && error) return <Button size="sm" onClick={() => refreshAuth()}>{t("Check account again")}</Button>;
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
  const { email } = user, pending = exit === "pending";
  const control = <Menu align="end" className="auth-menu w-60 sm:w-50" open={open} onOpenChange={setOpen} trigger={avatar
    ? <Pressable title={email ?? undefined} aria-label={name}
      className={cn("avatar", touchArea, picture, "relative grid place-items-center bg-(--color-bg-active) text-[13px]/[18px] font-medium text-foreground sm:text-xs/4")}>
      <UserAvatar src={user.avatarUrl} name={name} />
    </Pressable>
    : variant === "more" ? <Button variant="ghost" iconOnly aria-label={t("Account")}><Ellipsis aria-hidden="true" /></Button>
    : <Button title={email ?? undefined}><User2 size={14} /> {name} <ChevronDown aria-hidden="true" size={14} /></Button>}>
    <div className="px-2 py-1.5">
      <p className="m-0 truncate font-medium" title={name}>{name}</p>
      {email && email !== name && <p title={email} className={cn(smallText, "m-0 truncate text-(--color-text-secondary)")}>{email}</p>}
    </div>
    <MenuLinkItem closeOnClick render={<Link href="/account" />} icon={<Settings size={14} />} label={t("Settings")} />
    {!localOwner && <>
      <MenuItem disabled={pending} closeOnClick={false} icon={<Repeat size={14} />} label={t("Switch account")}
        onClick={() => switchAccount({ leave: another => void leave(another), close: () => setOpen(false), path: mounted })} />
      {exit === "failed" && <p role="alert" className={cn(errorText, "px-2 py-1")}>{t("Could not sign out. Try again.")}</p>}
      <MenuItem disabled={pending} closeOnClick={false} icon={<LogOut size={14} />} label={t("Sign out")}
        onClick={() => signOut({ leave: another => void leave(another), close: () => setOpen(false), path: mounted })} />
    </>}
  </Menu>;
  if (variant === "more") return control;
  const placed = <span className="account-trigger inline-flex items-center">{control}</span>;
  return avatar ? <span className={cn(slot, pictureSlot)}>{placed}</span> : placed;
}
