import { countText, formatDate, type Locale, type Translator } from "@reslope/contracts/i18n";

export function age(time: number, now: number, locale: Locale, t: Translator, short = false) {
  let amount = Math.max(0, Math.round((now - time) / 1000));
  if (amount < 60) return t("Just now");
  for (const [divisor, limit, singular, plural, brief] of [
    [60, 60, "{n} minute ago", "{n} minutes ago", "{n}m"],
    [60, 24, "{n} hour ago", "{n} hours ago", "{n}h"],
    [24, 30, "{n} day ago", "{n} days ago", "{n}d"],
  ] as const) {
    amount = Math.round(amount / divisor);
    if (amount < limit) return short ? t(brief, { n: amount }) : countText(t, amount, singular, plural);
  }
  return formatDate(time, locale);
}

export function uuid(bytes: Uint8Array) {
  const digits = Array.from(bytes, value => (value + 256).toString(16).slice(1));
  digits[6] = "4" + digits[6][1];
  digits[8] = (128 | (bytes[8] & 63)).toString(16);
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8), digits.slice(8, 10), digits.slice(10)]
    .map(group => group.join("")).join("-");
}
