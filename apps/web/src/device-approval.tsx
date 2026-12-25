import type { BrowserIdentity } from "@reslope/contracts/browser";
import type { Translator } from "@reslope/contracts/i18n";
import { Banner, Button, ButtonLink, Field, FocusCard, Input, Row, Rows } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { ArrowLeft, CircleAlert, CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { focusActions, focusFeedback, focusStack } from "./focus-classes";
import { loginPath, mountedPath } from "./paths";
import { RouterLink } from "./router-link";

type DeviceProps = { identity: BrowserIdentity; initialCode: string; basename: string; t: Translator };
/** The extra powers that a program asked for. The server approves them only when they come back. */
type Powers = { name: string | null; scopes: string[]; expiresAt: number };
type Submission = { state: "ready"; error?: string } | { state: "sending" | "confirm"; powers?: Powers } | { state: "approved" };

function power(scope: string, t: Translator) {
  switch (scope) {
    case "sign-ins": return { title: t("Manage your sign-ins"), description: t("See and end your sign-ins and connected apps") };
    case "workspaces": return { title: t("Manage your workspaces"), description: t("Change the members and settings of the workspaces you administer") };
    case "admin": return { title: t("Manage this server"), description: t("Change the accounts, artifacts and settings of everyone on it") };
  }
}

async function submitCode(endpoint: string, code: string, t: Translator, powers?: Powers): Promise<Submission> {
  try {
    const response = await fetch(endpoint, {
      method: "POST", credentials: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user_code: code, scopes: powers?.scopes }),
    });
    if (response.ok && (await response.json()).ok === true) return { state: "approved" };
    if (response.status === 403 || response.status === 409) {
      const answer = await response.json().catch(() => null);
      if (answer?.code === "role_required") return { state: "ready", error: t("This program asks for a power that your account does not have. Nothing was allowed.") };
      // A power that this page cannot name is never offered.
      if (answer?.code === "confirm_scopes" && answer.scopes.every((scope: string) => power(scope, t))) return { state: "confirm", powers: answer };
    }
    switch (response.status) {
      case 400: return { state: "ready", error: t("Enter the eight letters or digits shown in your terminal.") };
      case 401:
      case 403: return { state: "ready", error: t("Sign in again to authorize this device.") };
      case 404: return { state: "ready", error: t("The code is invalid, expired or already used.") };
      default: return { state: "ready", error: t("Device authorization failed. Please try again.") };
    }
  } catch {
    return { state: "ready", error: t("Could not reach the authorization service. Please try again.") };
  }
}

// Keep the name or link in the position chosen by the translation.
function insert(translate: (placeholder: string) => string, element: ReactNode) {
  const marker = "\u0000";
  const [start, end] = translate(marker).split(marker);
  return <>{start}{element}{end}</>;
}

function Confirmation({ t }: { t: Translator }) {
  const description = insert(accountPage => t("Authorization is complete; that side will pick up the token and continue within seconds. You can close this page. The token can be revoked at any time from your {accountPage}.", { accountPage }),
    <Link to="/account?tab=tokens">{t("account page")}</Link>);
  return <FocusCard glyph={<CircleCheck size={20} />} description={description} title={t("Back to your terminal")}>
    <span role="status">{t("Authorized")}</span>
  </FocusCard>;
}

function PowersCard({ powers, account, pending, onBack, onAllow, t }: {
  powers: Powers; account: string; pending: boolean; onBack(): void; onAllow(event: FormEvent<HTMLFormElement>): void; t: Translator;
}) {
  const date = new Intl.DateTimeFormat(useUi().locale, { dateStyle: "long" }).format(powers.expiresAt);
  return <FocusCard context={t("Device authorization")} title={t("Allow this program to do more as you?")} description={<>
    {powers.name && <>{insert(name => t("It calls itself \"{name}\".", { name }), <bdi className="wrap-anywhere">{powers.name}</bdi>)} </>}
    {insert(name => t("It can publish as {name}, and it also asks to:", { name }), <b>{account}</b>)}
  </>}>
    <Rows aria-label={t("Requested permissions")} className="w-full">
      {powers.scopes.map(scope => <Row key={scope} {...power(scope, t)} />)}
    </Rows>
    <form className={focusStack} method="post" onSubmit={onAllow}>
      <Banner icon={<TriangleAlert size={16} />} tone="warning">{t("Only allow a program that you started yourself just now.")}</Banner>
      <p className="m-0">{t("Access ends on {date}", { date })}</p>
      <div className={focusActions}>
        <Button autoFocus disabled={pending} onClick={onBack} size="lg" variant="ghost">
          <ArrowLeft aria-hidden="true" size={14} /> {t("Back")}
        </Button>
        <Button disabled={pending} aria-busy={pending} type="submit" size="lg" variant="primary">
          {pending && <Loader2 className="spin" aria-hidden="true" size={14} />} {t("Allow")}
        </Button>
      </div>
    </form>
  </FocusCard>;
}

function DeviceLogin({ basename, initialCode, t }: Omit<DeviceProps, "identity">) {
  const query = initialCode ? "?" + new URLSearchParams({ code: initialCode }) : "";
  const target = mountedPath(basename, "/activate" + query);
  const href = mountedPath(basename, loginPath(target));
  return <FocusCard context={t("Sign-in required")} title={t("Sign in to complete device authorization")}
    description={t("A terminal / agent session is asking to publish as you. Sign in to confirm.")}>
    <ButtonLink href={href} size="lg" variant="primary">{t("Sign in")}</ButtonLink>
  </FocusCard>;
}

export function DeviceActivationPage({ identity, basename, initialCode, t }: DeviceProps) {
  const navigate = useNavigate();
  const [code, setCode] = useState(initialCode);
  const [submission, setSubmission] = useState<Submission>({ state: "ready" });

  if (!identity.oidcEnabled) return <FocusCard context={t("Sign-in not enabled")} glyph={<CircleAlert size={20} />}
    title={t("This deployment has no identity provider yet")} description={t("Without an identity there are no publish tokens.")}>
    <ButtonLink href="/" component={RouterLink}>{t("Back to home")}</ButtonLink>
  </FocusCard>;
  if (!identity.user) return <DeviceLogin basename={basename} initialCode={initialCode} t={t} />;
  if (submission.state === "approved") return <Confirmation t={t} />;

  const pending = submission.state === "sending";
  const error = submission.state === "ready" ? submission.error : undefined;
  const powers = "powers" in submission ? submission.powers : undefined;
  const disabled = pending || !code.trim();
  const account = identity.user.displayName || identity.user.email || t("your account");
  const description = insert(name => t("A terminal / agent session is requesting a publish token. If you allow it, the sites it publishes belong to {name}; the token is long-lived and can be revoked at any time from your account page.", { name }),
    <b>{account}</b>);
  const rule = t("Only click Allow when the code comes from a session you started yourself");

  async function authorize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setSubmission({ state: "sending", powers });
    setSubmission(await submitCode(mountedPath(basename, "/api/v1/device/approve"), code, t, powers));
  }

  function back() {
    if (window.history.length > 1) void navigate(-1);
    else void navigate("/");
  }

  if (powers) return <PowersCard powers={powers} account={account} pending={pending} t={t} onAllow={authorize}
    onBack={() => setSubmission({ state: "ready" })} />;

  return <FocusCard context={t("Device authorization")} title={t("Allow this session to publish as you?")} description={description}>
    <Banner icon={<TriangleAlert size={16} />} tone="warning">
      {t("{rule} — never authorize a code someone else sent you.", { rule })}
    </Banner>
    <form className={focusStack} method="post" onSubmit={authorize}>
      <Field label={t("Authorization code")}>
        <Input required name="user_code" placeholder="XXXX-XXXX" autoComplete="off" spellCheck={false}
          aria-invalid={Boolean(error)} value={code} onChange={event => setCode(event.currentTarget.value)} />
      </Field>
      <div className={focusFeedback}>{error && <span role="alert">{error}</span>}</div>
      <div className={focusActions}>
        <Button onClick={back} aria-label={t("Go back")} size="lg" variant="ghost">
          <ArrowLeft aria-hidden="true" size={14} /> {t("Back")}
        </Button>
        <Button disabled={disabled} aria-busy={pending} type="submit" size="lg" variant="primary">
          {pending && <Loader2 className="spin" aria-hidden="true" size={14} />} {t("Allow")}
        </Button>
      </div>
    </form>
  </FocusCard>;
}
