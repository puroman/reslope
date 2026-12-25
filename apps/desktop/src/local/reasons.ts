import { translatorFor } from "@reslope/contracts/i18n";

const t = translatorFor("en");
/** Why the library is not running, in the words that the app and its log show. */
export const reasons = {
  "disk-full": t("The disk is full."),
  "in-use": t("Another copy of the app has this library open."),
  newer: t("A newer version of the app has used this library. Update the app to open it."),
  parts: t("A part of the app is missing or damaged. Install the app again."),
  failed: t("The library could not be started. The log says more."),
};
export type Reason = keyof typeof reasons;
