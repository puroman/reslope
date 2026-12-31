import { requireOptionalNativeModule } from "expo";

/** Only pass a title or symbol the person explicitly chose for system surfaces. */
export type AppleShortcut = {
  key: string;
  title?: string;
  icon?: "reslope" | "blue" | "green";
};

type AppleShortcuts = {
  available(): boolean;
  widgetAvailable(): boolean;
  register(key: string, title: string | null, icon: string | null): Promise<boolean>;
  remove(key: string): Promise<boolean>;
  hideNames(keys: string[]): Promise<boolean>;
  consume(): string | null;
  addListener(event: "onAppleShortcut", wake: () => void): { remove(): void };
};

const native = () => requireOptionalNativeModule<AppleShortcuts>("AppleShortcuts");
const valid = (key: unknown): key is string => typeof key === "string" && /^[a-f0-9]{32}$/.test(key);

export const appleShortcutsAvailable = () => native()?.available() ?? false;
export const appleWidgetAvailable = () => native()?.widgetAvailable() ?? false;

/** Registration makes an item selectable. Only the user can add it to the Home Screen. */
export async function registerAppleShortcut({ key, title, icon }: AppleShortcut): Promise<boolean> {
  if (!valid(key)) return false;
  return native()?.register(key, title ?? null, icon ?? null) ?? false;
}

export async function hideAppleShortcutNames(keys: string[]): Promise<boolean> {
  if (!keys.length || !keys.every(valid)) return false;
  return native()?.hideNames(keys) ?? false;
}

export async function removeAppleShortcut(key: string): Promise<boolean> {
  if (!valid(key)) return false;
  return native()?.remove(key) ?? false;
}

/** Subscribe first, then drain at startup and on each wake. The widget uses normal URL handling. */
export function consumeAppleShortcut(): string | null {
  const key = native()?.consume();
  return valid(key) ? key : null;
}

export function onAppleShortcut(wake: () => void): () => void {
  const subscription = native()?.addListener("onAppleShortcut", wake);
  return () => subscription?.remove();
}
