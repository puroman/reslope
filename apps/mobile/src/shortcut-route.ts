import { localLaunchKey } from "@reslope/contracts/launch";

// A second tap starts a new authorization even if this key is already on screen.
let turn = 0;
export const shortcutTurn = () => turn;

export function launchRoute(key: string) {
  return /^[a-f0-9]{32}$/.test(key) ? ("/launch/" + key + "?turn=" + ++turn) as `/launch/${string}` : null;
}

export function fromLauncher(path: string) {
  const key = localLaunchKey(path, "dev.reslope.app");
  return key && launchRoute(key);
}
