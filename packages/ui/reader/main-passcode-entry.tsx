import type { ReactNode, SubmitEventHandler } from "react";
import type { Translator } from "@reslope/contracts/i18n";
import { Button, ButtonLink, Field, FocusCard, Input } from "../design";
import { CurrentAccount, recoveryActions, recoveryNote } from "./access-notice";

const ERRORS: Record<string, string> = { slow: "Too many attempts. Try again later.", empty: "Please enter the passcode",
  unavailable: "The service is temporarily unavailable." };

/** A plain form, so that a passcode opens the artifact without any script. The desktop app passes `onSubmit`. */
export default function MainPasscodeEntry({ action, onSubmit, homeHref, version, error, label, signInEnabled, children, t }: {
  action: string;
  onSubmit?: SubmitEventHandler<HTMLFormElement>;
  homeHref: string;
  version?: string;
  error?: string;
  label?: string | null;
  signInEnabled: boolean;
  children: ReactNode;
  t: Translator;
}) {
  return <main id="main">
    <FocusCard title={t("Enter the passcode")} description={t("Ask the person who shared this link for its passcode.")}>
      <form className="grid w-full gap-2 text-start" action={action} method="post" onSubmit={onSubmit}>
        <Field id="main-passcode" label={t("Passcode")} hint={t("Passcodes are not case-sensitive.")}>
          <Input name="passcode" required maxLength={64} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            aria-invalid={Boolean(error)} aria-describedby="passcode-feedback" />
        </Field>
        {version && <Input type="hidden" name="version" value={version} />}
        <div id="passcode-feedback" className="min-h-5 text-[13px]/[18px] text-destructive sm:text-xs/4">{error && <span role="alert">{t(ERRORS[error] ?? "Incorrect passcode")}</span>}</div>
        <Button variant="primary" size="lg" type="submit">{t("Open artifact")}</Button>
      </form>
      <div className="grid w-full gap-2 border-t border-border pt-4">
        {signInEnabled && <p className={recoveryNote}>{t("Already have access? Sign in with the authorized account.")}</p>}
        <CurrentAccount label={label} t={t} />
        <div className={recoveryActions}>
          {children}
          <ButtonLink href={homeHref}>{t("Back to home")}</ButtonLink>
        </div>
      </div>
    </FocusCard>
  </main>;
}
