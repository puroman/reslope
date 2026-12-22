import { LOCALE_COOKIE, URL_LOCALE_COOKIE, resolveLocale } from "@reslope/contracts/i18n";
import { readCookie } from "./http";

export function localeFromRequest(input: Request) {
  const preference = readCookie(input, URL_LOCALE_COOKIE) ?? readCookie(input, LOCALE_COOKIE);
  return resolveLocale(preference, input.headers.get("accept-language"));
}
