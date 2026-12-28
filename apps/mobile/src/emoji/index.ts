import { t } from "../i18n";
import { plain } from "./plain";
import words from "./words.json";

const groups: Record<keyof typeof words, string> = {
  smileys_people: t("Smileys and people"), animals_nature: t("Animals and nature"), food_drink: t("Food and drink"), travel_places: t("Travel and places"),
  activities: t("Activities"), objects: t("Objects"), symbols: t("Symbols"), flags: t("Flags"),
};
const read = () => Object.entries(words).map(([group, lines]) => ({ name: groups[group as keyof typeof words], all: lines.split("\n").map(line => {
  const end = line.indexOf(" ");
  return { emoji: String.fromCodePoint(...line.slice(0, end).split("-").map(code => Number.parseInt(code, 16))), words: line.slice(end + 1) };
}) }));
let list: ReturnType<typeof read> | undefined;

/** The emoji that have every word of the text, or the start or a part of it, in their groups. */
export function findEmoji(text: string): { name: string; emoji: string[] }[] {
  const asked = plain(text).split(/\s+/);
  return (list ??= read()).map(({ name, all }) => ({ name, emoji: all.filter(each => asked.every(word => each.words.includes(word))).map(({ emoji }) => emoji) })).filter(({ emoji }) => emoji.length);
}
