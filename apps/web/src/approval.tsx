import type { BrowserAuthorization } from "@reslope/contracts/browser";
import type { Translator } from "@reslope/contracts/i18n";
import { Banner, Button, ButtonLink, FocusCard, Input, Row, Rows } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { Check, CircleAlert, TriangleAlert } from "lucide-react";
import { focusActions, focusStack } from "./focus-classes";
import { loginPath, mountedPath } from "./paths";
import { RouterLink } from "./router-link";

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
    case "session": return { title: t("Full access"), description: t("Open Reslope in the app signed in as you, with everything your account can do") };
    default: return { title: scope };
  }
}

function destinationWarning(kind: Consent["returnKind"], t: Translator) {
  switch (kind) {
    case "loopback": return t("That address is on your own computer. Continue only if you started this connection yourself.");
    case "native": return t("That address opens an app on this device, and another app could claim it. Continue only if you started this connection yourself.");
    case "web": return t("Only allow connections you started yourself.");
  }
}

function Permissions({ request, t }: { request: Consent; t: Translator }) {
  const host = request.returnHost;
  return <>
    <Rows aria-label={t("Requested permissions")} className="w-full">
      {request.scopes.map(scope => <Row key={scope} {...permission(scope, t)}>
        <Check aria-hidden="true" size={16} />
      </Row>)}
    </Rows>
    <div className={focusStack}>
      <Banner icon={<TriangleAlert size={16} />} tone="warning">{destinationWarning(request.returnKind, t)}</Banner>
      <p className="m-0 text-center text-[13px]/[18px] text-muted-foreground sm:text-xs/4">{request.returnKind === "native"
        ? t("After you decide you will be sent back to an app on this device ({host}).", { host })
        : t("After you decide you will be sent back to {host}.", { host })}</p>
    </div>
  </>;
}

export function AuthorizationPage({ basename, result, t }: ApprovalProps) {
  switch (result.kind) {
    case "invalid":
      return <FocusCard glyph={<CircleAlert size={20} />} description={explain(result.message, t)} title={t(result.title)}>
        <ButtonLink href="/" component={RouterLink}>{t("Back to home")}</ButtonLink>
      </FocusCard>;
    case "login":
      return <FocusCard description={t("Sign in to review the requested permissions.")} title={t("Sign in to connect an application")}>
        <div className={focusStack}>
          <SignInLinks t={t} guest={result.guestSignInEnabled} returnTo={result.returnTo} />
        </div>
      </FocusCard>;
    case "consent": {
      const app = result.clientName;
      const host = result.clientHost ?? t("registered application");
      const account = result.accountLabel ?? t("your account");
      return <FocusCard size="wide" title={t("Allow {app} to use your artifacts?", { app })}
        description={t("{app} ({host}) wants to access artifacts for {account}.", { app, host, account })}>
        <Permissions t={t} request={result} />
        <form className={focusActions} action={mountedPath(basename, "/oauth/decision")} method="post">
          <Input type="hidden" name="request" value={result.requestId} />
          <Button size="lg" type="submit" name="decision" value="deny">{t("Deny")}</Button>
          <Button size="lg" type="submit" name="decision" value="allow" variant="primary">{t("Allow")}</Button>
        </form>
      </FocusCard>;
    }
  }
}
