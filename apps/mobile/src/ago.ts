import { countText, DEFAULT_LOCALE, formatDate } from "@reslope/contracts/i18n";
import { t } from "@/i18n";

/** How long ago something was, in the web's words for a screen reader and short for the eye. After a month it is the date. */
export function ago(time: number, now = Date.now()) {
  const minutes = Math.max(0, now - time) / 60_000;
  if (minutes < 1) return { short: t("Just now"), words: t("Just now") };
  const [many, hours, days] = [minutes, minutes / 60, minutes / 1440].map(Math.round) as [number, number, number];
  if (many < 60) return { short: t("{n}m", { n: many }), words: countText(t, many, "{n} minute ago", "{n} minutes ago") };
  if (hours < 24) return { short: t("{n}h", { n: hours }), words: countText(t, hours, "{n} hour ago", "{n} hours ago") };
  if (days < 30) return { short: t("{n}d", { n: days }), words: countText(t, days, "{n} day ago", "{n} days ago") };
  const date = formatDate(time, DEFAULT_LOCALE);
  return { short: date, words: date };
}
