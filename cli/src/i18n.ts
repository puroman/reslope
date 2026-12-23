export function t(key: string, values: Record<string, string | number> = {}): string {
  return key.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder);
}
