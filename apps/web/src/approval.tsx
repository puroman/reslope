import type { BrowserAuthorization } from "@reslope/contracts/browser";
import type { Translator } from "@reslope/contracts/i18n";
import { Banner, Button, ButtonLink, FocusCard, Input, Row, Rows } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { focusActions, focusStack } from "./focus-classes";
import { HomeLink } from "./home-link";
import { loginPath, mountedPath } from "./paths";
import { SignInButton } from "./sign-in-button";

type Consent = Extract<BrowserAuthorization, { kind: "consent" }>;
type ApprovalProps = {
  basename: string;
  t: Translator;
  result: Exclude<BrowserAuthorization, { kind: "redirect" }>;
};

function explain(message: string, t: Translator) {
  const parameter = /^([a-z_]+) (must appear only once|is too long)$/.exec(message);
  if (parameter) return parameter[2] === "is too long"
    ? t("{parameter} is too long", { parameter: parameter[1] })
    : t("{parameter} must appear only once", { parameter: parameter[1] });
  const address = /^(.+) asked to be sent back to an address (it did not register|this server does not allow)\. Nothing was sent to it\.$/.exec(message);
  if (address) return address[2] === "it did not register"
    ? t("{app} asked to be sent back to an address it did not register. Nothing was sent to it.", { app: address[1] })
    : t("{app} asked to be sent back to an address this server does not allow. Nothing was sent to it.", { app: address[1] });
  const client = /^Clients from (\S+) are not allowed on this server$/.exec(message);
  if (client) return t("Clients from {host} are not allowed on this server", { host: client[1] });
  const metadata = /^The client metadata document could not be fetched \(HTTP ([1-5]\d{2})\)$/.exec(message);
  return metadata
    ? t("The client metadata document could not be fetched (HTTP {status})", { status: metadata[1] })
    : t(message);
}

export function SignInLinks({ t, returnTo, guest }: { t: Translator; returnTo: string; guest?: boolean }) {
  const { Link } = useUi();
  return (guest ? ["team", "guest"] : ["team"]).map(option => {
    const visitor = option === "guest";
    return <ButtonLink key={option} component={Link} size="lg" variant={visitor ? "ghost" : "primary"}
      data-sign-in={option} href={loginPath(returnTo, visitor)}>
      {visitor ? t("Sign in as a guest") : t("Sign in")}
    </ButtonLink>;
  });
}

function permission(scope: string, t: Translator) {
  switch (scope) {
    case "artifacts:read": return { title: t("Read"), description: t("Find, open and export your artifacts") };
    case "artifacts:write": return { title: t("Change"), description: t("Publish new artifacts; update, share, roll back and delete existing ones") };
    case "openid": return { title: t("Identity"), description: t("Identify your account to the connected application") };
    case "email": return { title: t("Email"), description: t("Share your verified email address with the connected application") };
    default: return { title: scope };
  }
}

function destination(kind: Consent["returnKind"], host: string, t: Translator) {
  switch (kind) {
    case "loopback": return t("You will be sent back to {host}, on your own computer.", { host });
    case "native": return t("You will be sent back to an app on this device ({host}). Another app could claim that address.", { host });
    case "web": return t("You will be sent back to {host}.", { host });
  }
}

/** Two accounts can have the same name. */
function Email({ accountEmail, accountLabel }: Consent) {
  return accountEmail && accountEmail !== accountLabel && <span className="mt-1 block text-[13px]/[18px] wrap-anywhere text-muted-foreground">{accountEmail}</span>;
}

/** Reslope's own app asks for everything. The server gives "session" to its identity alone, but any program on the device can use that identity. */
function OwnAppPage({ basename, result, t }: Omit<ApprovalProps, "result"> & { result: Consent }) {
  const phone = result.returnKind === "native";
  return <FocusCard title={phone ? t("Approve Reslope on this phone?") : t("Approve Reslope on this computer?")} description={<>
    {t("The app gets full access to your account: it can read, publish and comment as you.")}{" "}
    {t("You are signed in as {account}.", { account: result.accountLabel ?? t("your account") })} {t("You can revoke this in Settings.")}
    <Email {...result} />
  </>}>
    <Banner icon={<TriangleAlert size={16} />} tone="warning">
      {t("Allow only if you started signing in from the Reslope app yourself just now.")}{" "}
      {phone ? t("Otherwise deny: another app could take over the sign-in.") : t("Otherwise deny: another program may be asking.")}
    </Banner>
    <form className={focusStack} action={mountedPath(basename, "/oauth/decision")} method="post">
      <Input type="hidden" name="request" value={result.requestId} />
      <Button size="lg" type="submit" name="decision" value="allow" variant="primary">{t("Allow")}</Button>
      <Button size="lg" type="submit" name="decision" value="deny">{t("Deny")}</Button>
      <SignInButton another basename={basename} t={t} variant="ghost" size="lg" />
    </form>
  </FocusCard>;
}

export function AuthorizationPage({ basename, result, t }: ApprovalProps) {
  switch (result.kind) {
    case "invalid":
      return <FocusCard glyph={<CircleAlert size={20} />} description={explain(result.message, t)} title={t(result.title)}>
        <HomeLink t={t} />
      </FocusCard>;
    case "login":
      return <FocusCard description={t("Sign in to review the requested permissions.")} title={t("Sign in to connect an application")}>
        <div className={focusStack}>
          <SignInLinks t={t} guest={result.guestSignInEnabled} returnTo={result.returnTo} />
        </div>
      </FocusCard>;
    case "consent": {
      if (result.scopes.includes("session")) return <OwnAppPage basename={basename} result={result} t={t} />;
      const app = result.clientName;
      const host = result.clientHost ?? t("registered application");
      const account = result.accountLabel ?? t("your account");
      return <FocusCard size="wide" title={t("Allow {app} to use your artifacts?", { app })}
        description={<>{t("{app} ({host}) will act as {account}. You can revoke this in Settings.", { app, host, account })}<Email {...result} /></>}>
        <Rows aria-label={t("Requested permissions")} className="w-full">
          {result.scopes.map(scope => <Row key={scope} {...permission(scope, t)} />)}
        </Rows>
        <Banner icon={<TriangleAlert size={16} />} tone="warning">
          {destination(result.returnKind, result.returnHost, t)} {t("Only allow a connection that you started yourself.")}
        </Banner>
        <form className={focusActions} action={mountedPath(basename, "/oauth/decision")} method="post">
          <Input type="hidden" name="request" value={result.requestId} />
          <Button size="lg" type="submit" name="decision" value="deny">{t("Deny")}</Button>
          <Button size="lg" type="submit" name="decision" value="allow" variant="primary">{t("Allow")}</Button>
        </form>
      </FocusCard>;
    }
  }
}
