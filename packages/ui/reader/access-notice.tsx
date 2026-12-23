import { History, LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import type { Translator } from "@reslope/contracts/i18n";
import { ButtonLink, FocusCard } from "../design";

/** Small text and the row of ways out below a focus card. */
export const recoveryNote = "m-0 text-[13px]/[18px] text-(--color-text-secondary) sm:text-xs/4";
export const recoveryActions = "flex flex-wrap justify-center gap-2";

export function CurrentAccount({ label, t }: { label?: string | null; t: Translator }) {
  return label ? <p className={recoveryNote}>{t("Current account: {account}", { account: label })}</p> : null;
}

/** `viewing` is where someone who may read, but not edit, can go back to. */
export function ReaderAccessDenied({ signedIn, label, loginEnabled, home, viewing, marker, children, t }: {
  signedIn: boolean;
  label?: string | null;
  loginEnabled: boolean;
  home: string;
  viewing?: string;
  marker?: ReactNode;
  children: ReactNode;
  t: Translator;
}) {
  let reason = t("You do not have access to this site. Contact the site owner or the person who sent you the link, then retry once access is granted.");
  if (signedIn) reason = t("Your current account does not have access to this site. Contact the site owner or the person who sent you the link, then retry once access is granted.");
  if (viewing) reason = t("You do not have permission to edit this site. Contact the site owner or the person who sent you the link to request edit access.");
  if (!signedIn && loginEnabled) reason = t("You are not signed in. Sign in, then try opening this link again.");
  return <main id="main" className="focus-main">
    <FocusCard title={t("Access denied")} description={reason} glyph={<LockKeyhole size={20} />}>
      {marker}
      <CurrentAccount label={label} t={t} />
      <div className={recoveryActions}>
        {children}
        {viewing && <ButtonLink href={viewing}>{t("Back to site")}</ButtonLink>}
        <ButtonLink href={home}>{t("Back to home")}</ButtonLink>
      </div>
    </FocusCard>
  </main>;
}

export function ReaderVersionMissing({ current, home, t }: { current: string; home: string; t: Translator }) {
  return <main id="main" className="focus-main">
    <FocusCard title={t("Version not found")} glyph={<History size={20} />}
      description={t("The version this link points to does not exist or has been deleted. Try opening the current version of the site.")}>
      <div className={recoveryActions}>
        <ButtonLink variant="primary" href={current}>{t("Open current version")}</ButtonLink>
        <ButtonLink href={home}>{t("Back to home")}</ButtonLink>
      </div>
    </FocusCard>
  </main>;
}
