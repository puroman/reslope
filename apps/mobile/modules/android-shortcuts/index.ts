import { requireOptionalNativeModule } from "expo";

export type PinResult = "requested" | "unsupported" | "failed";

const shortcuts = () => requireOptionalNativeModule<{
  supported(): boolean;
  request(key: string, title: string, pngBase64: string): Promise<PinResult>;
  disable(key: string): Promise<boolean>;
}>("ReslopeAndroidShortcuts");

const localKey = /^[0-9a-f]{32}$/;

export function supported(): boolean {
  try { return shortcuts()?.supported() === true; } catch { return false; }
}

/** Android asks separately for confirmation. Even if it accepts this request, the person can cancel. */
export async function request(key: string, title: string, pngBase64: string): Promise<PinResult> {
  if (!localKey.test(key) || title.length > 128 || pngBase64.length > 4 * Math.ceil(1024 * 1024 / 3)) return "failed";
  try {
    const module = shortcuts();
    if (!module) return "unsupported";
    const result = await module.request(key, title, pngBase64);
    return result === "requested" || result === "unsupported" ? result : "failed";
  } catch { return "failed"; }
}

/** Disable the Android entry if possible. Always forget the local binding independently. */
export async function disable(key: string): Promise<boolean> {
  if (!localKey.test(key)) return false;
  try { return await shortcuts()?.disable(key) === true; } catch { return false; }
}
