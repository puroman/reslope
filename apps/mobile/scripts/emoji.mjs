// Makes `src/emoji/words.json`, the emoji that the app offers and the words that find them, from the list of the web's picker.
//   bun run emoji              after a change of `emoji-picker-react`. A test fails until then.
import { writeFileSync } from "node:fs";
import data from "../../../node_modules/emoji-picker-react/src/data/emojis.json";
import { plain } from "../src/emoji/plain.ts";

/** What the oldest iPhone that the app runs on can draw. On an older system a newer one is an empty box. */
const newest = 15;

/** One line for each emoji. A word that is part of another one finds nothing more. All of it is ASCII: with any other letter in
    it, the app's bundle takes two bytes for each. */
export const words = () => Object.fromEntries(Object.entries(data.emojis).filter(([, all]) => all.length).map(([group, all]) => [group, all.filter(({ a }) => Number(a) <= newest).map(({ u, n }) => {
  const names = [...new Set(n.map(name => plain(name).replace(/[’‘]/g, "'").replace(/[^ -~]/g, "").trim()))];
  return `${u} ${names.filter(name => !names.some(other => other !== name && other.includes(name))).join(",")}`;
}).join("\n")]));

if (import.meta.main) writeFileSync(new URL("../src/emoji/words.json", import.meta.url), JSON.stringify(words(), null, 1) + "\n");
