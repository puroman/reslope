export const MAX_TAGS_PER_SITE = 20;
const MAX_TAG_LENGTH = 48;
const NOT_WORD = /[^\p{L}\p{N}._-]+/gu;

export function normalizeTag(raw: string): string | null {
  const text = raw.normalize("NFKC").trim().toLowerCase().replace(/^#/, "");
  const colon = text.indexOf(":");
  const part = (value: string) => value.trim().replace(/\s+/g, "-").replace(NOT_WORD, "").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  const tag = colon > 0 ? `${part(text.slice(0, colon))}:${part(text.slice(colon + 1))}` : part(text);
  if (!tag || tag.startsWith(":") || tag.endsWith(":") || tag.length > MAX_TAG_LENGTH) return null;
  return tag;
}

export function normalizeGroupName(raw: string): string | null {
  const name = raw.trim().toLowerCase().replace(/\s+/g, "-");
  return /^[a-z0-9][a-z0-9_-]{0,23}$/.test(name) ? name : null;
}

export function splitTag(tag: string, groups: readonly string[]): { group: string | null; value: string } {
  const colon = tag.indexOf(":");
  if (colon > 0 && groups.includes(tag.slice(0, colon))) return { group: tag.slice(0, colon), value: tag.slice(colon + 1) };
  return { group: null, value: tag };
}

export function orderTags(tags: readonly string[], groups: readonly string[]): string[] {
  const rank = (tag: string) => {
    const { group } = splitTag(tag, groups);
    return group ? groups.indexOf(group) : groups.length;
  };
  return [...tags].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
