export function parseSkillText(source: string) {
  const meta: { name?: string; description?: string } = {};
  const end = source.startsWith("---\n") ? source.indexOf("\n---", 4) : -1;
  if (end < 0) return { meta, body: source };
  const fields = source.slice(4, end);
  for (const [, key, value] of fields.matchAll(/^[ \t]*(name|description)[ \t]*:(.*)$/gm)) {
    if (key === "name" || key === "description") meta[key] = value.trim();
  }
  return { meta, body: source.slice(end + 4).replace(/^\n+/, "") };
}
