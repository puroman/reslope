import type { Locale, Translator } from "@reslope/contracts/i18n";
import { age } from "./shell/core/format";

export const relTime = (time: number, t: Translator, locale: Locale = "en", now = Date.now()) => age(time, now, locale, t);
