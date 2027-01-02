export const DEFAULT_LOCALE = "en" as const;
export const LOCALES = [DEFAULT_LOCALE] as const;
export type Locale = typeof LOCALES[number];
export const LOCALE_COOKIE = "reslope_locale", URL_LOCALE_COOKIE = "reslope_locale_url";
/** Over HTTPS the browser refuses these names from any other host, so a sibling site cannot set them. */
export const localeCookies = (secure: boolean) => {
  const prefix = secure ? "__Host-" : "";
  return { locale: prefix + LOCALE_COOKIE, url: prefix + URL_LOCALE_COOKIE };
};
export type Params = Record<string, number | string>;
export type Translator = (key: string, params?: Params) => string;

export const interpolate: Translator = (key, values) => {
  if (!values) return key;
  return key.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder);
};

export const translate = (_locale: Locale, key: string, params?: Params) => interpolate(key, params);
export const translatorFor = (locale: Locale): Translator => (key, params) => translate(locale, key, params);
export const formatDate = (ts: number, locale: Locale) => new Date(ts).toLocaleDateString(`${locale}-US`);
export const countText = (t: Translator, n: number, one: string, other: string) => t(n === 1 ? one : other, { n });

function supported(value?: string | null): Locale | null {
  return /^en(?:-|$)/.test(value?.trim().toLowerCase() ?? "") ? DEFAULT_LOCALE : null;
}

export function resolveLocale(explicit: string | null | undefined, acceptLanguage?: string | null): Locale {
  const preferred = supported(explicit);
  if (preferred) return preferred;
  for (const range of acceptLanguage?.split(",") ?? []) {
    const language = supported(range.split(";", 1)[0]);
    if (language) return language;
  }
  return DEFAULT_LOCALE;
}

export function localeFromSearch(search: string) {
  try { return supported(new URLSearchParams(search).get("lang")); }
  catch { return null; }
}
