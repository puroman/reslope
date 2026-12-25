import { Button, ButtonLink, Field, FocusCard, Input } from "@reslope/ui/design";
import MainPasscodeForm from "@reslope/ui/reader/main-passcode-entry";
import { ForgetUnavailableVisit } from "./recent-directory";
import { ArtifactPage } from "./reader";
import type { BrowserIdentity } from "@reslope/contracts/browser";
import { switchAccount } from "@reslope/ui/account/switch-account";
import { useUi } from "@reslope/ui/runtime";
import { useState } from "react";
import { SignInLinks } from "./approval";
import { FileX, History, LockKeyhole, UserX } from "lucide-react";
import { focusFeedback, focusStack } from "./focus-classes";
import { HomeLink } from "./home-link";
import type { translator } from "./i18n";
import { usePasscodeSubmit } from "./passcode-submit";
import { loginPath, mountedPath } from "./paths";
import type { ShellPage } from "./presentation";

type Translator = ReturnType<typeof translator>;

export { AuthorizationPage, SignInLinks } from "./approval";
export { DeviceActivationPage } from "./device-approval";

/** One button: another account, or the first one. */
function ReaderRecoveryActions({ identity, basename, t, primary = true }: { identity: BrowserIdentity; basename: string; t: Translator; primary?: boolean }) {
  const { path } = useUi();
  const [status, setStatus] = useState<"idle" | "busy" | "failed">("idle");
  async function signIn(another: boolean) {
    setStatus("busy");
    try {
      const target = location.pathname + location.search + location.hash;
      const href = loginPath(target) + (another ? "&switch_account=1" : "");
      if (another) {
        const logout = await fetch(mountedPath(basename, "/api/v1/auth/logout"), { method: "POST", credentials: "same-origin", cache: "no-store" });
        if (!logout.ok || (await logout.json()).ok !== true) throw new Error("Sign-out failed");
      }
      location.assign(mountedPath(basename, href));
    } catch {
      setStatus("failed");
    }
  }
  return <>
    {identity.oidcEnabled && <Button {...primary && { variant: "primary", size: "lg", className: "w-full" }} disabled={status === "busy"}
      onClick={() => identity.user ? switchAccount({ leave: another => void signIn(another), close() {}, path }) : void signIn(false)}>{identity.user ? t("Switch account") : t("Sign in")}</Button>}
    {status === "failed" && <p role="alert">{t("Could not sign out. Please try again.")}</p>}
  </>;
}

export function MainPasscodePage({ page, basename, t }: { page: Extract<ShellPage, { page: "main-passcode" }>; basename: string; t: Translator }) {
  const { slug, version, error, identity } = page;
  const { onSubmit, unavailable } = usePasscodeSubmit();
  const action = mountedPath(basename, `/api/v1/artifacts/${encodeURIComponent(slug)}/main-sharing/unlock`);
  return <MainPasscodeForm action={action} onSubmit={onSubmit} homeHref={mountedPath(basename, "/")} version={version} error={unavailable ? "unavailable" : error}
    label={identity.user?.email || identity.user?.displayName} signInEnabled={identity.oidcEnabled} t={t}>
    <ReaderRecoveryActions identity={identity} basename={basename} t={t} primary={false} />
  </MainPasscodeForm>;
}

export function ReaderRecoveryPage({ page, basename, t }: {
  page: Extract<ShellPage, { page: "reader-denied" | "reader-version-missing" }>;
  basename: string;
  t: Translator;
}) {
  if (page.page === "reader-version-missing") return <main id="main">
    <FocusCard title={t("Version not found")} glyph={<History size={20} />} description={t("This version does not exist or was deleted.")}>
      <div className={focusStack}>
        <ButtonLink variant="primary" size="lg" href={mountedPath(basename, `/s/${encodeURIComponent(page.slug)}`)}>{t("Open current version")}</ButtonLink>
        <HomeLink quiet t={t} />
      </div>
    </FocusCard>
  </main>;
  return <main id="main">
    <ForgetUnavailableVisit />
    <NoAccess title={t("Access denied")} opens={t("Sign in with your account to open this artifact.")} identity={page.identity} basename={basename} t={t} />
  </main>;
}

/** Asks a visitor to sign in, and names the account that did not help. */
export function NoAccess({ title, opens, identity, basename, t }: { title: string; opens: string; identity: BrowserIdentity; basename: string; t: Translator }) {
  const { user, oidcEnabled } = identity;
  const signIn = !user && oidcEnabled;
  return <FocusCard title={signIn ? t("Sign in to view") : title} glyph={<LockKeyhole size={20} />} description={signIn ? opens : <>
    {user && <>{t("You are signed in as {account}.", { account: user.email || user.displayName || t("your account") })} </>}
    {t("Ask the person who sent you this link for access.")}
  </>}>
    <div className={focusStack}>
      <ReaderRecoveryActions identity={identity} basename={basename} t={t} />
      {!signIn && <HomeLink quiet={oidcEnabled} t={t} />}
    </div>
  </FocusCard>;
}

export function SharePage({ page, basename, t }: { page: Extract<ShellPage, { page: "share" }>; basename: string; t: Translator }) {
  const { share, token, version, instance } = page;
  const { onSubmit, unavailable } = usePasscodeSubmit();
  const unlockError = unavailable ? "unavailable" : page.unlockError;
  const versionQuery = version ? `?${new URLSearchParams({ version })}` : "";
  if (share.kind === "read") {
    const { slug, title, description, artifactKind, mode, version, visit, discussion, status } = share;
    return <ArtifactPage artifact={{ slug, title, description, kind: artifactKind, version, visit, discussion, status }}
      shareToken={token} shareMode={mode} readerBinding={page.readerBinding} />;
  }
  if (share.kind === "passcode") {
    const messages = {
      wrong: t("Incorrect passcode. Please try again."),
      empty: t("Please enter the passcode."),
      slow: t("Too many attempts. Please try again later."),
      unavailable: t("The service is temporarily unavailable."),
    };
    return <FocusCard title={t("Enter the passcode")}
      description={t("The person who shared this link protected it with a passcode.")}>
      <form method="post" className={focusStack} action={mountedPath(basename, `/api/v1/shares/${encodeURIComponent(token)}/unlock${versionQuery}`)} onSubmit={onSubmit}>
        <Field label={t("Passcode")}>
          <Input name="passcode" autoComplete="off" spellCheck={false} required maxLength={64}
            aria-invalid={!!unlockError} aria-describedby="share-passcode-feedback" />
        </Field>
        <div className={focusFeedback} id="share-passcode-feedback">{unlockError && <span role="alert">{messages[unlockError]}</span>}</div>
        <Button type="submit" variant="primary" size="lg">{t("View")}</Button>
      </form>
    </FocusCard>;
  }
  if (share.kind === "login") {
    const returnTo = `/v/${encodeURIComponent(token)}${versionQuery}`;
    return <FocusCard title={t("Sign in to view")} glyph={<LockKeyhole size={20} />}
      description={t("Sign in with your account to open this artifact.")}>
      {instance?.signInEnabled ? <div className={focusStack}><SignInLinks returnTo={returnTo} t={t} /></div>
        : <p className="m-0">{t("This deployment has no sign-in configured yet. Ask the person who shared it for a different link.")}</p>}
    </FocusCard>;
  }
  if (share.kind === "gone") return <LinkGone t={t} />;
  return <FocusCard title={t("Access denied")} glyph={<UserX size={20} />}
    description={t("Your account is not on this link's access list. Ask the person who shared this artifact for access.")}>
    <HomeLink t={t} />
  </FocusCard>;
}

export function LinkGone({ t }: { t: Translator }) {
  return <FocusCard title={t("This link is no longer valid")} description={t("Ask the person who shared it for a new link.")} glyph={<FileX size={20} />}>
    <ForgetUnavailableVisit />
    <HomeLink t={t} />
  </FocusCard>;
}
