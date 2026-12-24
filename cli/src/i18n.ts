export function t(key: string, values: Record<string, string | number> = {}): string {
  return key.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder);
}

/** Text from a server, made safe to print on one line of a terminal. */
export const oneLine = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ");
