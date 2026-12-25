import { RouterLink } from "./router-link";
import { Button, ButtonLink, Field, FocusCard, Input } from "@reslope/ui/design";
import { ReaderAccessDenied, ReaderVersionMissing } from "@reslope/ui/reader/access-notice";
import MainPasscodeForm from "@reslope/ui/reader/main-passcode-entry";
import { ForgetUnavailableVisit } from "./recent-directory";
import { ArtifactPage } from "./reader";
import type { BrowserIdentity } from "@reslope/contracts/browser";
import { useState } from "react";
import { SignInLinks } from "./approval";
import { LockKeyhole, UserX, FileX } from "lucide-react";
import { focusFeedback, focusStack } from "./focus-classes";
import type { translator } from "./i18n";
import { usePasscodeSubmit } from "./passcode-submit";
import { loginPath, mountedPath } from "./paths";
import type { ShellPage } from "./presentation";

type Translator = ReturnType<typeof translator>;

export { AuthorizationPage, SignInLinks } from "./approval";
export { DeviceActivationPage } from "./device-approval";

function ReaderRecoveryActions({ identity, basename, t, primary = true }: { identity: BrowserIdentity; basename: string; t: Translator; primary?: boolean }) {
  const [status, setStatus] = useState<"idle" | "busy" | "failed">("idle");
  async function signIn(switchAccount: boolean) {
    setStatus("busy");
    try {
      const target = location.pathname + location.search + location.hash;
      const href = loginPath(target) + (switchAccount ? "&switch_account=1" : "");
      if (switchAccount) {
        const logout = await fetch(mountedPath(basename, "/api/v1/auth/logout"), { method: "POST", credentials: "same-origin", cache: "no-store" });
        if (!logout.ok || (await logout.json()).ok !== true) throw new Error("Sign-out failed");
      }
      location.assign(mountedPath(basename, href));
    } catch {
      setStatus("failed");
    }
  }
  return <>
    {!identity.user && identity.oidcEnabled
      ? <Button variant={primary ? "primary" : "secondary"} disabled={status === "busy"} onClick={() => void signIn(false)}>{t("Sign in and retry")}</Button>
      : <Button variant={primary ? "primary" : "secondary"} disabled={status === "busy"} onClick={() => location.reload()}>{t("Retry access")}</Button>}
    {identity.user && identity.oidcEnabled && <Button disabled={status === "busy"} onClick={() => void signIn(true)}>{t("Switch account")}</Button>}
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
  const home = mountedPath(basename, "/");
  if (page.page === "reader-version-missing") {
    return <ReaderVersionMissing current={mountedPath(basename, `/s/${encodeURIComponent(page.slug)}`)} home={home} t={t} />;
  }
  const { identity } = page;
  return <ReaderAccessDenied signedIn={Boolean(identity.user)} label={identity.user?.email || identity.user?.displayName}
    loginEnabled={identity.oidcEnabled} home={home} marker={<ForgetUnavailableVisit />} t={t}>
    <ReaderRecoveryActions identity={identity} basename={basename} t={t} />
  </ReaderAccessDenied>;
}

export function SharePage({ page, basename, t }: { page: Extract<ShellPage, { page: "share" }>; basename: string; t: Translator }) {
  const { share, token, version, instance } = page;
  const { onSubmit, unavailable } = usePasscodeSubmit();
  const unlockError = unavailable ? "unavailable" : page.unlockError;
  const versionQuery = version ? `?${new URLSearchParams({ version })}` : "";
  if (share.kind === "read") {
    const { slug, title, description, artifactKind, mode, version, visit, discussion, status, forkNeedsLogin } = share;
    return <ArtifactPage artifact={{ slug, title, description, kind: artifactKind, version, visit, discussion, status, forkNeedsLogin }}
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
      description={t("Sign in with your account to open this shared artifact.")}>
      {instance?.signInEnabled ? <div className={focusStack}><SignInLinks returnTo={returnTo} t={t} /></div>
        : <p className="m-0">{t("This deployment has no sign-in configured yet. Ask the person who shared it for a different link.")}</p>}
    </FocusCard>;
  }
  const forbidden = share.kind === "forbidden";
  return <FocusCard title={t(forbidden ? "Your account is not on this link's access list" : "This link is no longer valid")}
    description={t(forbidden ? "Ask the person who shared this artifact to give you access." : "Ask the person who shared this artifact for a new link.")}
    glyph={forbidden ? <UserX size={20} /> : <FileX size={20} />}>
    {!forbidden && <ForgetUnavailableVisit />}
    <ButtonLink component={RouterLink} href="/">{t("Back to home")}</ButtonLink>
  </FocusCard>;
}
