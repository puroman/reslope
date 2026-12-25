import type { Locale, Translator } from "@reslope/contracts/i18n";
import { age } from "./shell/core/format";

export const relTime = (time: number, t: Translator, locale: Locale = "en", now = Date.now()) => age(time, now, locale, t);
/** "2h" instead of "2 hours ago", for a phone. */
export const shortTime = (time: number, t: Translator, locale: Locale) => age(time, Date.now(), locale, t, true);
