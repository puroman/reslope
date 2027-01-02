// Checks a record against the fields of its collection, and finds what it refers to.
import type { Issue, SiteRules } from "./rules";
import { canonicalPath, own, storedLocale } from "./rules";
import { bare, fill } from "./paths";
import type { Collection, Field } from "./schema";

export type Data = Record<string, unknown>;
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
/** An address that is safe in a link: another site, or a path of this one. */
export const safeLink = (value: string) => {
  if (/[\0-\x20\x7f\\]/.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  const url = URL.parse(value);
  return !!url && ["https:", "http:", "mailto:", "tel:"].includes(url.protocol) && !url.username && !url.password;
};
/** A picture: a file of the version by its address, or an object of the media store by its ID. */
export const isMedia = (value: string) => /^med_[A-Za-z0-9_-]+$/.test(value);

/** Text that a page, a feed or the database could not take. Null when it is fine. */
const broken = (value: unknown): string | null => typeof value === "string" ? /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(value) ? "has control characters." : value.isWellFormed() ? null : "has half a character, such as a cut emoji."
  : value && typeof value === "object" ? Object.entries(value).map(([name, inner]) => broken(name) ?? broken(inner)).find(Boolean) ?? null : null;

/** A value whose plugin still has to look at it. */
export interface Custom { field: string; use: string; value: unknown }
/** Returns the record as it is saved. Null means that a field has no value. */
export function checkRecord(collection: Collection, input: Data): { data: Data; issues: Issue[]; custom: Custom[] } {
  const issues: Issue[] = [], custom: Custom[] = [];
  const object = (fields: Record<string, Field>, value: Data, at: string): Data => {
    const result: Data = {};
    for (const name of Object.keys(value)) if (!own(fields, name)) issues.push({ field: at + name, message: "is not a field of this collection." });
    for (const [name, field] of Object.entries(fields)) {
      const given = own(value, name);
      if (given === undefined || given === null) {
        if (field.required) issues.push({ field: at + name, message: "is required." });
      } else result[name] = one(field, given, at + name);
    }
    return result;
  };
  const one = (field: Field, value: unknown, at: string): unknown => {
    const say = (message: string) => { issues.push({ field: at, message }); return value; };
    const text = (most: number) => typeof value !== "string" ? "must be text." : value.length > most ? `may have up to ${most} characters.` : null;
    const bad = ["object", "list"].includes(field.type) ? null : broken(value);
    if (bad) return say(bad);
    switch (field.type) {
      case "slug": return typeof value !== "string" || !SLUG.test(value) || value.length > 200 ? say("must be lowercase letters, digits and single hyphens, such as my-first-post.") : value;
      case "string": case "markdown": {
        const wrong = text(field.maxLength ?? (field.type === "string" ? 10_000 : 200_000));
        return wrong ? say(wrong) : field.required && !(value as string).trim() ? say("is required.") : value;
      }
      case "url": return typeof value !== "string" || value.length > 2000 || !safeLink(value) ? say("must be an https address or a path that starts with /.") : value;
      case "asset": return typeof value !== "string" || value.length > 1000 || !(isMedia(value) || (value.startsWith("/") && safeLink(value))) ? say("must be the path of a file, such as /img/a.png, or the ID of a media object.") : value;
      case "date": return typeof value !== "string" || !DATE.test(value) || Number.isNaN(Date.parse(value)) || !sameDay(value) ? say("must be a date such as 2026-05-31 or 2026-05-31T12:00:00Z.") : value;
      case "boolean": return typeof value !== "boolean" ? say("must be true or false.") : value;
      case "number": return typeof value !== "number" || !Number.isFinite(value) ? say("must be a number.") : value < (field.min ?? -Infinity) || value > (field.max ?? Infinity) ? say(`must be between ${field.min ?? "any"} and ${field.max ?? "any"}.`) : value;
      case "enum": return !field.options.includes(value as string) ? say(`must be one of ${field.options.join(", ")}.`) : value;
      case "strings": return !Array.isArray(value) || value.length > 200 || value.some(word => typeof word !== "string" || !word.trim() || word.length > 200) ? say("must be a list of up to 200 short texts.") : [...new Set(value)];
      case "custom": custom.push({ field: at, use: field.use, value }); return value;
      case "object": return !isObject(value) ? say("must be an object.") : object(field.fields, value, at + ".");
      case "list": return !Array.isArray(value) || value.length > (field.maxItems ?? 100) ? say(`must be a list of up to ${field.maxItems ?? 100}.`) : value.map((item, index) => one(field.of, item, `${at}.${index}`));
    }
  };
  return { data: object(collection.fields, input, ""), issues, custom };
}
const isObject = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
/** Date.parse takes 31 February for 3 March. */
const sameDay = (value: string) => { const [year, month, day] = value.slice(0, 10).split("-").map(Number); return new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day && month <= 12; };

/** Every picture that a record names. With `open`, only those in fields that visitors see. */
export function assetsOf(collection: Collection, data: Data, open = false): string[] {
  const found = new Set<string>();
  const walk = (field: Field, value: unknown) => {
    if (value === undefined || value === null) return;
    if (field.type === "asset") found.add(value as string);
    if (field.type === "object") for (const [name, inner] of Object.entries(field.fields)) walk(inner, own(value as Data, name));
    if (field.type === "list") for (const item of value as unknown[]) walk(field.of, item);
    // A picture inside an article, written as ![…](med_…).
    if (field.type === "markdown") for (const [, id] of (value as string).matchAll(/\]\(\s*<?(med_[A-Za-z0-9_-]+)/g)) found.add(id);
  };
  for (const [name, field] of Object.entries(collection.fields)) if (!open || collection.publicFields.includes(name)) walk(field, own(data, name));
  return [...found];
}

/** Where the record is shown. `locale` is the stored one. Null when no route shows single records of its collection. */
export function addressOf(rules: SiteRules, collection: string, slug: string | null, locale: string): string | null {
  const route = slug && rules.routes.find(one => one.collection === collection && one.lookup && storedLocale(rules, one.locale) === locale);
  return route ? canonicalPath(rules, bare(fill(route.pattern.source, { slug }))) : null;
}
