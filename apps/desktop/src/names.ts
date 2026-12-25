import type { Account } from "@reslope/connections";
import { translatorFor } from "@reslope/contracts/i18n";

const t = translatorFor("en");
/** What the app calls a person. A server can leave out both the email and the name. */
export const nameOf = ({ subject, email, displayName }: Account = {}) => email ?? displayName ?? (subject ? t("Unnamed account") : undefined);
