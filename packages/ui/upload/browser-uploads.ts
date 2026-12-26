import type { Translator } from "@reslope/contracts/i18n";
import { browserRandomId } from "../browser-random-id";
import { createUploads, type UploadBrowser, type UploadForm } from "./core/publish";

/** Private browsing and blocked storage only cost the memory of interrupted uploads. */
const optional = <T>(step: () => T) => { try { return step(); } catch { return null; } };

function multipart({ file, fields }: UploadForm) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set("file", file, file.name);
  return form;
}

export function uploadBrowser(request: typeof fetch, base = "", account: UploadBrowser["account"] = () => null): UploadBrowser {
  const name = (key: string) => `archive-upload:${base}:${key}`;
  return {
    async send(path, { form, ...message } = {}) {
      const response = await request(path, form ? { ...message, body: multipart(form) } : message).catch(() => null);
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
    account,
    saved: {
      get: key => optional(() => localStorage.getItem(name(key))),
      set: (key, value) => { optional(() => localStorage.setItem(name(key), value)); },
      delete: key => { optional(() => localStorage.removeItem(name(key))); },
    },
    newKey: browserRandomId,
  };
}

/** The upload core of one screen. */
export const browserUploads = (request: typeof fetch, t: Translator, base: string, account: UploadBrowser["account"]) =>
  createUploads(uploadBrowser(request, base.replace(/\/$/, ""), account), t);
