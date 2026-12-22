import type { Translator } from "@reslope/contracts/i18n";
import { browserRandomId } from "../browser-random-id";
import { rememberEditToken } from "../editor/edit-token";
import { createUploads, type Upload, type UploadBrowser, type UploadEvents } from "./core/publish";

/** Private browsing and blocked storage only cost the memory of interrupted archives. */
const optional = <T>(step: () => T) => { try { return step(); } catch { return null; } };

export function uploadBrowser(request: typeof fetch, base = ""): UploadBrowser {
  const name = (key: string) => `archive-upload:${base}:${key}`;
  return {
    async send(path, message) {
      const response = await request(path, message).catch(() => null);
      const data = await response?.json().catch(() => null);
      if (!response || !data && response.ok) return { status: 0, data: {} };
      return { status: response.status, data: data && typeof data === "object" ? data : {} };
    },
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

/** The upload core of one screen. A guest's edit token is kept, or they could not change the page later. */
export function browserUploads(request: typeof fetch, t: Translator, base: string) {
  const uploads = createUploads(uploadBrowser(request, base.replace(/\/$/, "")), t);
  return {
    async publish(upload: Upload, events?: UploadEvents) {
      const result = await uploads.publish(upload, events);
      if (result && "editToken" in result && result.editToken) rememberEditToken(result.slug, result.editToken);
      return result;
    },
  };
}
