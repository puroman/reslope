import type { MountedPath } from "@reslope/contracts/mount-path";

/**
 * Takes the place of `packages/ui/account/switch-account.ts`: in the app every account stays signed in. The app catches this address, stays on the page and
 * offers the other accounts of the server.
 */
export function switchAccount({ close, path }: { close(): void; path: MountedPath }) {
  close();
  window.location.assign(path("/api/auth/login?switch_account=1"));
}
export const switchInMenu = true;
/** The app catches this address too, and asks first: what the person has not sent is deleted with the sign-in. */
export function signOut({ close, path }: { close(): void; path: MountedPath }) {
  close();
  window.location.assign(path("/api/desktop/sign-out"));
}
