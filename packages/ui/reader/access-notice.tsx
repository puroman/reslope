import type { Translator } from "@reslope/contracts/i18n";

/** Small text and the row of ways out below the passcode. */
export const recoveryNote = "m-0 text-[13px]/[18px] text-(--color-text-secondary) sm:text-xs/4";
export const recoveryActions = "flex flex-wrap justify-center gap-2";

export function CurrentAccount({ label, t }: { label?: string | null; t: Translator }) {
  return label ? <p className={recoveryNote}>{t("Current account: {account}", { account: label })}</p> : null;
}
