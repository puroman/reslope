import { localeCookies, resolveLocale } from "@reslope/contracts/i18n";
import { isSecureRequest, readCookie } from "./http";

export function localeFromRequest(input: Request) {
  const names = localeCookies(isSecureRequest(input));
  const preference = readCookie(input, names.url) ?? readCookie(input, names.locale);
  return resolveLocale(preference, input.headers.get("accept-language"));
}
