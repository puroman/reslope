import Picker, { Categories as Group, EmojiStyle, SuggestionMode, Theme } from "emoji-picker-react";
import type { CSSProperties } from "react";
import { useT } from "./locale";

const section = (category: Group, name: string) => ({ category, name });

/* The library sets its colors and sizes on its own root, so only a style there replaces them. */
const look = {
  "--epr-bg-color": "transparent", "--epr-picker-border-color": "transparent", "--epr-text-color": "var(--color-text-secondary)",
  "--epr-highlight-color": "var(--ring)", "--epr-category-icon-active-color": "var(--ring)", "--epr-category-icon-inactive-color": "var(--color-text-secondary)",
  "--epr-hover-bg-color": "var(--accent)", "--epr-focus-bg-color": "var(--accent)", "--epr-category-label-bg-color": "var(--card)",
  "--epr-search-input-bg-color": "var(--background)", "--epr-search-input-text-color": "var(--foreground)", "--epr-search-border-color": "var(--color-border-field)",
  "--epr-emoji-variation-picker-bg-color": "var(--popover)", "--epr-skin-tone-picker-menu-color": "var(--popover)",
  "--epr-horizontal-padding": "4px", "--epr-header-padding": "8px 4px", "--epr-emoji-size": "26px", "--epr-emoji-padding": "6px",
} as CSSProperties;

export default function FullEmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  const t = useT();
  const categories = [
    section(Group.SUGGESTED, t("Recently used")), section(Group.SMILEYS_PEOPLE, t("Smileys and people")),
    section(Group.ANIMALS_NATURE, t("Animals and nature")), section(Group.FOOD_DRINK, t("Food and drink")),
    section(Group.TRAVEL_PLACES, t("Travel and places")), section(Group.ACTIVITIES, t("Activities")),
    section(Group.OBJECTS, t("Objects")), section(Group.SYMBOLS, t("Symbols")), section(Group.FLAGS, t("Flags")),
  ];
  return <Picker categories={categories} suggestedEmojisMode={SuggestionMode.RECENT} onEmojiClick={({ emoji }) => onSelect(emoji)}
    autoFocusSearch searchPlaceholder={t("Search emoji")} searchClearButtonLabel={t("Clear search")}
    emojiStyle={EmojiStyle.NATIVE} theme={Theme.LIGHT} previewConfig={{ showPreview: false }} width="100%" height={350} style={look}
    className="[&_*]:[font-family:inherit]! [&_.epr-emoji-category-label]:text-sm! [&_.epr-emoji-category-label]:font-medium! [&_.epr-emoji-category-label]:normal-case!" />;
}
