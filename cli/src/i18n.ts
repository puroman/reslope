export function t(key: string, values: Record<string, string | number> = {}): string {
  return key.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder);
}

/** JSON for a terminal: the control characters that JSON.stringify leaves alone are escaped too. */
export const jsonText = (value: unknown, indent?: number) => JSON.stringify(value, null, indent)
  ?.replace(/[\x7f-\x9f\u2028\u2029]/g, sign => "\\u" + sign.charCodeAt(0).toString(16).padStart(4, "0"));

/** Text from a server, made safe to print on one line of a terminal. Characters that turn the direction of what follows are shown as \u202e. */
export const oneLine = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ")
  .replace(/[\u202a-\u202e\u2066-\u2069]/g, char => "\\u" + char.charCodeAt(0).toString(16));
