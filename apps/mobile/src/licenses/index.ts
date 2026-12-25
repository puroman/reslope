import { Platform } from "react-native";

export interface Licenses {
  /** In the order of the alphabet. `texts` are places in the list below. */
  parts: { name: string; license: string; texts: number[] }[];
  /** Each only once: many parts share one. */
  texts: string[];
}

/** What the app is made of, from `scripts/licenses.mjs`. The first page that asks loads it, not the start of the app. */
export const readLicenses = () => (Platform.OS === "ios" ? require("./ios.json") : require("./android.json")) as Licenses;
