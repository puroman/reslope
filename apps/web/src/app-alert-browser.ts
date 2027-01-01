import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import type { MountedPath } from "@reslope/contracts/mount-path";

/** Check the original version, current declaration, live access and the account again at delivery. */
export async function alertAccess(path: MountedPath, slug: string, account: string, version: string) {
  const query = new URLSearchParams({ version_id: version });
  const response = await fetch(path(`/api/v1/artifacts/${encodeURIComponent(slug)}/data/runtime?${query}`), {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { [ACCOUNT_HEADER]: account, "content-type": "application/json" }, body: JSON.stringify({ action: "permissions" }),
  });
  if (response.status >= 500 || response.status === 429) throw new Error("Retry checking access");
  return response.ok && response.headers.get(ACCOUNT_HEADER) === account && (await response.json()).alerts === "granted";
}

/** Only invoked by a click in the reader's own settings. Browser permission alone never opts an app in. */
export async function enableBackground(path: MountedPath) {
  try {
    if (typeof Notification === "undefined" || await Notification.requestPermission() !== "granted") return false;
    const scope = path("/launch/");
    if (navigator.serviceWorker) await navigator.serviceWorker.register(scope + "offline.js", { scope }).catch(() => {});
    return true;
  } catch { return false; }
}

/** Phone browsers require a service worker. No private details, links or page-supplied text reach a lock screen. */
export async function showBackground(path: MountedPath, body: string) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
    const worker = await navigator.serviceWorker?.getRegistration(path("/launch/")).catch(() => undefined);
    if (worker?.active && worker.showNotification) await worker.showNotification("Reslope", { body });
    else new Notification("Reslope", { body });
    return true;
  } catch { return false; }
}
