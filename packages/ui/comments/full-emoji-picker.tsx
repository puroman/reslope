import Picker, { Categories as Group, EmojiStyle, SuggestionMode, Theme } from "emoji-picker-react";
import { useT } from "./locale";

const section = (category: Group, name: string) => ({ category, name });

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
    emojiStyle={EmojiStyle.NATIVE} theme={Theme.LIGHT} previewConfig={{ showPreview: false }} width="100%" height={350} />;
}
