export { LOCALE_COOKIE, URL_LOCALE_COOKIE, translatorFor as translator, type Locale } from "@reslope/contracts/i18n";

export function localeFor(tag: string | null | undefined): "en" | undefined {
  const value = tag?.trim().toLowerCase();
  if (value === "en" || value?.startsWith("en-")) return "en";
}
