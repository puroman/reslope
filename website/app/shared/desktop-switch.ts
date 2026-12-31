export const switchInMenu = true;
export function switchAccount() {
  window.parent?.postMessage({ type: "site:desktop-show", show: "switch-account" }, "*");
}

export function signOut() {
  window.parent?.postMessage({ type: "site:desktop-sign-out" }, "*");
}
