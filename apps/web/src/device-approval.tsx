import type { BrowserIdentity } from "@reslope/contracts/browser";
import type { Translator } from "@reslope/contracts/i18n";
import { power } from "@reslope/ui/account/token-powers";
import { Banner, Button, ButtonLink, Field, FocusCard, Input, Row, Rows } from "@reslope/ui/design";
import { pageFetch } from "@reslope/ui/page-account";
import { useUi } from "@reslope/ui/runtime";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { focusActions, focusFeedback, focusStack } from "./focus-classes";
import { HomeLink } from "./home-link";
import { loginPath, mountedPath } from "./paths";

type DeviceProps = { identity: BrowserIdentity; initialCode: string; basename: string; t: Translator };
/** The extra powers that a program asked for. The server approves them only when they come back. */
type Powers = { name: string | null; scopes: string[]; expiresAt: number | null };
/** The other thing it can ask for, alone: a token that only reads and does not end. */
const readsOnly = (scopes: string[]) => scopes.length === 1 && scopes[0] === "read";
type Submission = { state: "ready"; error?: string } | { state: "sending" | "confirm"; powers?: Powers } | { state: "approved" };

async function submitCode(endpoint: string, code: string, t: Translator, powers?: Powers): Promise<Submission> {
  try {
    const response = await pageFetch(endpoint, {
      method: "POST", credentials: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user_code: code, scopes: powers?.scopes }),
    });
    if (response.ok && (await response.json()).ok === true) return { state: "approved" };
    if (response.status === 403 || response.status === 409) {
      const answer = await response.json().catch(() => null);
      if (answer?.code === "role_required") return { state: "ready", error: t("This program asks for more than your account can do.") };
      // A power that this page cannot name is never offered.
      if (answer?.code === "confirm_scopes" && (readsOnly(answer.scopes) || answer.scopes.every((scope: string) => power(scope, t)))) return { state: "confirm", powers: answer };
    }
    switch (response.status) {
      case 400: return { state: "ready", error: t("Enter the eight characters from your terminal.") };
      case 401:
      case 403: return { state: "ready", error: t("Reload this page and sign in again.") };
      case 404: return { state: "ready", error: t("This code is wrong, expired or already used.") };
      default: return { state: "ready", error: t("Could not allow the program. Try again.") };
    }
  } catch {
    return { state: "ready", error: t("Could not reach the server. Try again.") };
  }
}

// Keep the name or link in the position chosen by the translation.
function insert(translate: (placeholder: string) => string, element: ReactNode) {
  const marker = "\u0000";
  const [start, end] = translate(marker).split(marker);
  return <>{start}{element}{end}</>;
}

function Confirmation({ t }: { t: Translator }) {
  return <FocusCard glyph={<CircleCheck size={20} />} title={<span role="status">{t("Allowed")}</span>}
    description={insert(settings => t("Go back to your terminal, it continues by itself. You can revoke this in {settings}.", { settings }),
      <Link to="/account?tab=tokens">{t("Settings")}</Link>)} />;
}

function PowersCard({ powers, account, pending, onBack, onAllow, t }: {
  powers: Powers; account: string; pending: boolean; onBack(): void; onAllow(event: FormEvent<HTMLFormElement>): void; t: Translator;
}) {
  const { locale } = useUi(), reads = readsOnly(powers.scopes);
  const date = powers.expiresAt === null ? null : new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(powers.expiresAt);
  return <FocusCard title={reads ? t("Allow this program to read as you?") : t("Allow this program to do more as you?")} description={<>
    {powers.name && <>{insert(name => t("It calls itself \"{name}\".", { name }), <bdi className="wrap-anywhere">{powers.name}</bdi>)} </>}
    {insert(name => reads ? t("It can read the artifacts, comments and data that {name} can open. It cannot change or delete anything.", { name })
      : t("It can publish as {name}, and it also asks to:", { name }), <b>{account}</b>)}
  </>}>
    {!reads && <Rows aria-label={t("Requested permissions")} className="w-full">
      {powers.scopes.map(scope => <Row key={scope} {...power(scope, t)} />)}
    </Rows>}
    <form className={focusStack} method="post" onSubmit={onAllow}>
      <Banner icon={<TriangleAlert size={16} />} tone="warning">
        {date === null ? t("Only allow a program that you started yourself just now. You can revoke it in Settings at any time.")
          : t("Only allow a program that you started yourself just now. Access ends on {date}, or when you revoke it in Settings.", { date })}
      </Banner>
      <div className={focusActions}>
        <Button autoFocus disabled={pending} onClick={onBack} size="lg" variant="ghost">{t("Back")}</Button>
        <Button disabled={pending} busy={pending} type="submit" size="lg" variant="primary">{t("Allow")}</Button>
      </div>
    </form>
  </FocusCard>;
}

function DeviceLogin({ basename, initialCode, t }: Omit<DeviceProps, "identity">) {
  const query = initialCode ? "?" + new URLSearchParams({ code: initialCode }) : "";
  const target = mountedPath(basename, "/activate" + query);
  const href = mountedPath(basename, loginPath(target));
  return <FocusCard title={t("Sign in to continue")} description={t("A program is asking to publish as you.")}>
    <ButtonLink className="w-full" href={href} size="lg" variant="primary">{t("Sign in")}</ButtonLink>
  </FocusCard>;
}

export function DeviceActivationPage({ identity, basename, initialCode, t }: DeviceProps) {
  const [code, setCode] = useState(initialCode);
  const [submission, setSubmission] = useState<Submission>({ state: "ready" });

  if (!identity.oidcEnabled) return <FocusCard glyph={<CircleAlert size={20} />} title={t("Sign-in is not set up")}
    description={t("This server has no accounts, so there is nothing to allow.")}><HomeLink t={t} /></FocusCard>;
  if (!identity.user) return <DeviceLogin basename={basename} initialCode={initialCode} t={t} />;
  if (submission.state === "approved") return <Confirmation t={t} />;

  const pending = submission.state === "sending";
  const error = submission.state === "ready" ? submission.error : undefined;
  const powers = "powers" in submission ? submission.powers : undefined;
  const disabled = pending || !code.trim();
  const account = identity.user.displayName || identity.user.email || t("your account");
  async function authorize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setSubmission({ state: "sending", powers });
    setSubmission(await submitCode(mountedPath(basename, "/api/v1/device/approve"), code, t, powers));
  }

  if (powers) return <PowersCard powers={powers} account={account} pending={pending} t={t} onAllow={authorize}
    onBack={() => setSubmission({ state: "ready" })} />;

  return <FocusCard title={t("Allow this program to publish as you?")}
    description={insert(name => t("It can read, publish, change and delete artifacts as {name} until you revoke it in Settings.", { name }), <b>{account}</b>)}>
    <Banner icon={<TriangleAlert size={16} />} tone="warning">{t("Only allow a code from a program you started yourself, never one somebody sent you.")}</Banner>
    <form className={focusStack} method="post" onSubmit={authorize}>
      <Field label={t("Code")}>
        <Input required name="user_code" placeholder="XXXX-XXXX" autoComplete="off" spellCheck={false}
          aria-invalid={Boolean(error)} value={code} onChange={event => setCode(event.currentTarget.value)} />
      </Field>
      <div className={focusFeedback}>{error && <span role="alert">{error}</span>}</div>
      <Button disabled={disabled} busy={pending} type="submit" size="lg" variant="primary">{t("Allow")}</Button>
    </form>
  </FocusCard>;
}
