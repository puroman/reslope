import { translatorFor } from "@reslope/contracts/i18n";

const t = translatorFor("en");
/** Why the library is not running, in the words that the app and its log show. A title above them says already that it does not run. */
export const reasons = {
  "disk-full": t("The disk is full."),
  "in-use": t("Another copy of the app has this library open."),
  newer: t("A newer version of the app has used this library. Update the app to open it."),
  parts: t("A part of the app is missing or damaged. Install the app again."),
  "no-room": t("Before a new version opens your library for the first time, the app makes a copy of the database. There is too little space for it."),
  "no-copy": t("Before a new version opens your library for the first time, the app makes a copy of the database. This time it could not."),
  linked: t("Before a new version opens your library for the first time, the app makes a copy of the database. It cannot do that here, because a folder of the database is a link to another place."),
  "linked-restore": t("The app cannot put the copy back because the database or its copy contains a link to another place. Both are still in the data folder."),
  "put-back": t("The database is as it was before the update."),
  failed: t("The log says more."),
};
export type Reason = keyof typeof reasons;
