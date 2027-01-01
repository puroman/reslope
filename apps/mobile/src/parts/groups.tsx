import { Button, Form, HStack, Image, LabeledContent, Menu, Picker, RNHostView, Section, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { accessibilityElement, accessibilityHidden, accessibilityHint, background, font, foregroundStyle, listRowBackground, listRowInsets, multilineTextAlignment, pickerStyle, scrollContentBackground, scrollEdgeEffectStyle, tag, tint } from "@expo/ui/swift-ui/modifiers";
import { useWindowDimensions } from "react-native";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { useColors } from "@/theme";
import { Host } from "./host";
import { icons, type IconName } from "./icons";
import { SwitchRow } from "./switch";

interface BaseRow {
  /** Tells rows with the same title apart. */
  id?: string;
  title: string;
}

/** A row that only shows something, beside its title or below it. */
type PlainRow = BaseRow & {
  leading?: never;
  icon?: never;
  kind?: never;
  opens?: never;
  hint?: never;
  onPress?: never;
} & ({ value: string; subtitle?: never } | { subtitle: string; value?: never });

/** A row to tap, with either a second line or a value. */
type ActionRow = BaseRow & {
  leading?: ReactElement;
  icon?: IconName;
  /** `action` adds something, `danger` takes something away. */
  kind?: "action" | "danger";
  /** What a tap leads to: another screen, a choice in a menu, or the browser. */
  opens?: "screen" | "choice" | "browser";
  /** What a screen reader says after the title, where the eye sees nothing of it. */
  hint?: string;
  onPress: () => void;
} & ({ subtitle?: string; value?: never } | { subtitle?: never; value?: string });

interface Setting extends BaseRow {
  on: boolean;
  onChange: (on: boolean) => void;
}

/** One of several, chosen in a menu that the row opens. */
interface Choice extends BaseRow {
  options: string[];
  /** Its place in `options`. */
  chosen: number;
  /** What the row says in place of the chosen one. */
  value?: string;
  /** A second line below the title, in place of any value. */
  subtitle?: string;
  onChoose: (index: number) => void;
}

export type Row = PlainRow | ActionRow | Setting | Choice;

export interface GroupProps {
  title?: string;
  footer?: string;
  rows: Row[];
}

/** A page of groups that scrolls. `top` is a React Native view above the first group. */
export function GroupedPage({ top, children }: { top?: ReactElement; children: ReactNode }) {
  const colors = useColors();
  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[scrollContentBackground("hidden"), background(colors.grouped), scrollEdgeEffectStyle("soft", "top")]}>
        {top && (
          <Section>
            <HStack modifiers={[listRowBackground("transparent"), listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 })]}>
              <Spacer />
              <RNHostView matchContents>{top}</RNHostView>
              <Spacer />
            </HStack>
          </Section>
        )}
        {children}
      </Form>
    </Host>
  );
}

/** Rows that belong together, on a card of their own. */
export function Group({ title, footer, rows }: GroupProps) {
  // The system's own gray for these is too weak on the page.
  const quiet = [foregroundStyle(useColors()["muted-foreground"])];
  return (
    <Section header={title && <Text modifiers={quiet}>{title}</Text>} footer={footer && <Text modifiers={quiet}>{footer}</Text>}>
      {rows.map(row => <GroupRow key={row.id ?? row.title} {...row} />)}
    </Section>
  );
}

const ends = { screen: icons.forward, choice: icons.choice, browser: icons.external };
type SymbolName = ComponentProps<typeof Image>["systemName"];

function GroupRow(row: Row) {
  const colors = useColors();
  const card = listRowBackground(colors.card);
  // A value beside its title leaves large text no room.
  const stacked = useWindowDimensions().fontScale > 1.3;
  if ("on" in row) {
    return <SwitchRow title={row.title} on={row.on} onChange={row.onChange} modifiers={[card]} />;
  }

  const choices = "options" in row && row.options.map((option, index) => <Text key={index} modifiers={[tag(index)]}>{option}</Text>);
  if (choices && !stacked && !row.value && !row.subtitle) {
    return (
      <Picker selection={row.chosen} onSelectionChange={row.onChoose} modifiers={[card, pickerStyle("menu"), tint(colors["muted-foreground"])]}
        label={<Text modifiers={[font({ textStyle: "body", weight: "medium" }), foregroundStyle(colors.foreground)]}>{row.title}</Text>}>
        {choices}
      </Picker>
    );
  }

  const { title, value, leading, icon, kind, opens, hint, onPress }: PlainRow | ActionRow = "options" in row
    ? { title: row.title, ...(row.subtitle ? { subtitle: row.subtitle } : { value: row.value ?? row.options[row.chosen] }), opens: "choice", onPress() {} } : row;
  const quiet = foregroundStyle(colors["muted-foreground"]);
  const strong = [
    font({ textStyle: "body", weight: kind === "danger" ? "regular" : "medium" }),
    foregroundStyle(kind === "action" ? colors["accent-text"] : kind === "danger" ? colors.destructive : colors.foreground),
  ];
  if (value && !onPress) return <LabeledContent label={<Text modifiers={strong}>{title}</Text>} modifiers={[card]}><Text modifiers={[font({ textStyle: "body" }), quiet]}>{value}</Text></LabeledContent>;
  const below = ("subtitle" in row ? row.subtitle : undefined) ?? (stacked ? value : undefined);
  const texts = (
    <VStack alignment="leading" spacing={2} modifiers={[multilineTextAlignment("leading")]}>
      <Text modifiers={strong}>{title}</Text>
      {below && <Text modifiers={[font({ textStyle: "footnote" }), quiet]}>{below}</Text>}
    </VStack>
  );
  if (!onPress) return <HStack modifiers={[card, accessibilityElement("combine")]}>{texts}</HStack>;
  const label = (
    <HStack spacing={12}>
      {leading && <RNHostView matchContents>{leading}</RNHostView>}
      {icon && <Image systemName={icons[icon] as SymbolName} modifiers={[...strong, accessibilityHidden(true)]} />}
      {texts}
      <Spacer />
      {!stacked && value && <Text modifiers={[font({ textStyle: "body" }), quiet]}>{value}</Text>}
      {opens && <Image systemName={ends[opens] as SymbolName} modifiers={[font({ textStyle: "footnote", weight: "semibold" }), quiet, accessibilityHidden(true)]} />}
    </HStack>
  );
  // The system's own row for a choice cuts the title off when large text needs a second line for the value.
  if ("options" in row) return <Menu label={label} modifiers={[card]}><Picker selection={row.chosen} onSelectionChange={row.onChoose} modifiers={[pickerStyle("inline")]}>{choices}</Picker></Menu>;
  return <Button onPress={onPress} modifiers={hint ? [card, accessibilityHint(hint)] : [card]}>{label}</Button>;
}
