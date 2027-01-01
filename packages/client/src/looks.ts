import type { PublicInstance } from "@reslope/contracts/instance";
import { isInstanceColor, isInstanceMark, isInstanceTheme } from "@reslope/contracts/instance-look";

export type InstanceLook = Pick<PublicInstance, "color" | "theme" | "mark">;

/** The same allowlist for a reply, a saved look and the desktop page. */
export function instanceLook(value: unknown): InstanceLook {
  const { color, theme, mark } = (value ?? {}) as InstanceLook;
  return {
    ...(isInstanceColor(color) && { color }),
    ...(isInstanceTheme(theme) && { theme }),
    ...(isInstanceMark(mark) && { mark }),
  };
}

/** The mount path is part of the key. All accounts on one installation share its look. */
export function readLooks(read: () => string | null, servers: readonly { baseUrl: string }[]) {
  const looks = new Map<string, InstanceLook>();
  try {
    const saved = JSON.parse(read() ?? "{}");
    for (const { baseUrl } of servers) {
      const look = instanceLook(saved?.[baseUrl]);
      if (Object.keys(look).length) looks.set(baseUrl, look);
    }
  } catch { /* A missing or damaged cache must not prevent opening the library. */ }
  return looks;
}

/** Only a successful answer can remove a previous choice, including a return to the defaults. */
export function updateLook(looks: Map<string, InstanceLook>, baseUrl: string, instance: unknown) {
  const look = instanceLook(instance);
  if (JSON.stringify(looks.get(baseUrl) ?? {}) === JSON.stringify(look)) return false;
  if (Object.keys(look).length) looks.set(baseUrl, look);
  else looks.delete(baseUrl);
  return true;
}
