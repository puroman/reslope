import type { BrowserIdentity } from "@reslope/contracts/browser";
import type { Translator } from "@reslope/contracts/i18n";
import { Banner, Button, ButtonLink, Field, FocusCard, Input } from "@reslope/ui/design";
import { ArrowLeft, CircleAlert, CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { focusActions, focusFeedback, focusStack } from "./focus-classes";
import { loginPath, mountedPath } from "./paths";
import { RouterLink } from "./router-link";

type DeviceProps = { identity: BrowserIdentity; initialCode: string; basename: string; t: Translator };
type Submission = { state: "ready"; error?: string } | { state: "sending" } | { state: "approved" };

async function submitCode(endpoint: string, code: string, t: Translator): Promise<Submission> {
  try {
    const response = await fetch(endpoint, {
      method: "POST", credentials: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user_code: code }),
    });
    if (response.ok && (await response.json()).ok === true) return { state: "approved" };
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
  const disabled = pending || !code.trim();
  const account = identity.user.displayName || identity.user.email || t("your account");
  const description = insert(name => t("A terminal / agent session is requesting a publish token. If you allow it, the sites it publishes belong to {name}; the token is long-lived and can be revoked at any time from your account page.", { name }),
    <b>{account}</b>);
  const rule = t("Only click Allow when the code comes from a session you started yourself");

  async function authorize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setSubmission({ state: "sending" });
    setSubmission(await submitCode(mountedPath(basename, "/api/v1/device/approve"), code, t));
  }

  function back() {
    if (window.history.length > 1) void navigate(-1);
    else void navigate("/");
  }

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
