import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import * as shortcuts from "../modules/android-shortcuts";
import type { Placement } from "./shortcuts";

// Only these bundled icons can leave the app. Never a library thumbnail address.
const artwork = {
  reslope: require("../assets/shortcuts/reslope.png"),
  blue: require("../assets/shortcuts/blue.png"),
  green: require("../assets/shortcuts/green.png"),
};

export const placement: Placement = {
  supported: async () => shortcuts.supported(),
  async request(key, { title, icon }) {
    const asset = await Asset.fromModule(artwork[icon]).downloadAsync();
    if (!asset.localUri) throw new Error("Missing launcher icon");
    const result = await shortcuts.request(key, title, await new File(asset.localUri).base64());
    if (result === "failed") throw new Error("Launcher request failed");
    return result;
  },
  async disable(key) { await shortcuts.disable(key); },
};

// Android delivers a regular explicit launch intent, handled by +native-intent.
export const watchActions = (_receive: (key: string) => void): (() => void) => () => {};
