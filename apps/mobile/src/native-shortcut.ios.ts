import { AppState } from "react-native";
import { appleShortcutsAvailable, registerAppleShortcut, consumeAppleShortcut, onAppleShortcut, hideAppleShortcutNames, removeAppleShortcut } from "../modules/apple-shortcuts";
import type { Placement } from "./shortcuts";

export const placement: Placement = {
  supported: async () => appleShortcutsAvailable(),
  async request(key, choice) {
    const { title, icon, personalized } = choice;
    if (!await registerAppleShortcut({ key, ...(personalized && { title, icon }) })) throw new Error("Registration failed");
    return { registered: personalized ? title : "Reslope · " + key.slice(0, 4).toUpperCase() };
  },
  async hideNames(keys) { await hideAppleShortcutNames(keys); },
  async disable(key) { await removeAppleShortcut(key); },
};

/** The intent can run before JS exists, while the app is backgrounded or while the reader is already visible. */
export function watchActions(receive: (key: string) => void) {
  const check = () => {
    const key = consumeAppleShortcut();
    if (key) receive(key);
  };
  const stop = onAppleShortcut(check);
  const changes = AppState.addEventListener("change", state => { if (state === "active") check(); });
  check();
  return () => { stop(); changes.remove(); };
}
