import type { ReactNode } from "react";
import type { Translator } from "@reslope/contracts/i18n";
import { Button, ButtonLink, Field, FocusCard, Input } from "../design";
import { CurrentAccount } from "./access-notice";

const ERRORS: Record<string, string> = { slow: "Too many attempts. Try again later.", empty: "Please enter the passcode" };

/** A plain form, so that a passcode opens the artifact without any script. */
export default function MainPasscodeEntry({ action, homeHref, version, error, label, signInEnabled, children, t }: {
  action: string;
  homeHref: string;
  version?: string;
  error?: string;
  label?: string | null;
  signInEnabled: boolean;
  children: ReactNode;
  t: Translator;
}) {
  return <main id="main" className="focus-main">
    <FocusCard title={t("Enter the passcode")} description={t("Ask the person who shared this link for its passcode.")}>
      <form className="passcode-form" action={action} method="post">
        <Field id="main-passcode" label={t("Passcode")} hint={t("Passcodes are not case-sensitive.")}>
          <Input name="passcode" required maxLength={64} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            aria-invalid={Boolean(error)} aria-describedby="passcode-feedback" />
        </Field>
        {version && <Input type="hidden" name="version" value={version} />}
        <div id="passcode-feedback" className="passcode-feedback">{error && <span role="alert">{t(ERRORS[error] ?? "Incorrect passcode")}</span>}</div>
        <Button variant="primary" size="lg" type="submit">{t("Open artifact")}</Button>
      </form>
      <div className="passcode-recovery">
        {signInEnabled && <p className="reader-recovery-note">{t("Already have access? Sign in with the authorized account.")}</p>}
        <CurrentAccount label={label} t={t} />
        <div className="reader-recovery-actions">
          {children}
          <ButtonLink href={homeHref}>{t("Back to home")}</ButtonLink>
        </div>
      </div>
    </FocusCard>
  </main>;
}
