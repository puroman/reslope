import type { Translator } from "@reslope/contracts/i18n";
import { browserRandomId } from "../browser-random-id";
import { createUploads, type UploadBrowser } from "./core/publish";

/** Private browsing and blocked storage only cost the memory of interrupted uploads. */
const optional = <T>(step: () => T) => { try { return step(); } catch { return null; } };

/** `account` tells the people who use one browser apart. */
export function uploadBrowser(request: typeof fetch, base = "", account: () => string | undefined = () => undefined): UploadBrowser {
  const name = (key: string) => `archive-upload:${base}:${account() ?? "anonymous"}:${key}`;
  return {
    async send(path, message) {
      const response = await request(path, message).catch(() => null);
      const data = await response?.json().catch(() => null);
      if (!response || !data && response.ok) return { status: 0, data: {} };
      return { status: response.status, data: data && typeof data === "object" ? data : {} };
    },
    now: Date.now,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    async digest(data) {
      if (!globalThis.crypto?.subtle) return null;
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await data.arrayBuffer()));
      return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    },
    saved: {
      get: key => optional(() => localStorage.getItem(name(key))),
      set: (key, value) => { optional(() => localStorage.setItem(name(key), value)); },
      delete: key => { optional(() => localStorage.removeItem(name(key))); },
    },
    newKey: browserRandomId,
  };
}

/** The upload core of one screen. */
export const browserUploads = (request: typeof fetch, t: Translator, base: string, account: () => string | undefined) =>
  createUploads(uploadBrowser(request, base.replace(/\/$/, ""), account), t);
