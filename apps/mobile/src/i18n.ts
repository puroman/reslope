import { DEFAULT_LOCALE, translatorFor } from "@reslope/contracts/i18n";

/** The web's own translator. Its React hook lives in `packages/ui`, which needs a browser. */
export const t = translatorFor(DEFAULT_LOCALE);
