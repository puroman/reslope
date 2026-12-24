import { Button, Form, HStack, Image, LabeledContent, RNHostView, Section, Spacer, Text, Toggle, VStack } from "@expo/ui/swift-ui";
import { accessibilityHidden, background, font, foregroundStyle, listRowBackground, listRowInsets, scrollContentBackground, scrollEdgeEffectStyle } from "@expo/ui/swift-ui/modifiers";
import { useWindowDimensions } from "react-native";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { useColors } from "@/theme";
import { Host } from "./host";
import { icons, type IconName } from "./icons";

interface BaseRow {
  /** Tells rows with the same title apart. */
  id?: string;
  title: string;
}

/** A row that only shows a value. */
interface ValueRow extends BaseRow {
  value: string;
  subtitle?: never;
  icon?: never;
  kind?: never;
  opens?: never;
  onPress?: never;
}

/** A row to tap, with either a second line or a value. */
type ActionRow = BaseRow & {
  icon?: IconName;
  /** `action` adds something, `danger` takes something away. */
  kind?: "action" | "danger";
  /** What a tap leads to: another screen, a choice in a menu, or the browser. */
  opens?: "screen" | "choice" | "browser";
  onPress: () => void;
} & ({ subtitle?: string; value?: never } | { subtitle?: never; value?: string });

interface SwitchRow extends BaseRow {
  on: boolean;
  onChange: (on: boolean) => void;
}

export type Row = ValueRow | ActionRow | SwitchRow;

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

const ends = { screen: "chevron.forward", choice: icons.choice, browser: icons.external };
type SymbolName = ComponentProps<typeof Image>["systemName"];

function GroupRow(row: Row) {
  const colors = useColors();
  const card = listRowBackground(colors.card);
  // A value beside its title leaves large text no room.
  const stacked = useWindowDimensions().fontScale > 1.3;
  if ("on" in row) {
    return <Toggle label={row.title} isOn={row.on} onIsOnChange={row.onChange} modifiers={[card, font({ textStyle: "body", weight: "medium" }), foregroundStyle(colors.foreground)]} />;
  }

  const { title, value, icon, kind, opens, onPress } = row;
  const quiet = foregroundStyle(colors["muted-foreground"]);
  const strong = [
    font({ textStyle: "body", weight: kind === "danger" ? "regular" : "medium" }),
    foregroundStyle(kind === "action" ? colors["accent-text"] : kind === "danger" ? colors.destructive : colors.foreground),
  ];
  if (!onPress) return <LabeledContent label={<Text modifiers={strong}>{title}</Text>} modifiers={[card]}><Text modifiers={[font({ textStyle: "body" }), quiet]}>{value}</Text></LabeledContent>;
  const below = row.subtitle ?? (stacked ? value : undefined);
  return (
    <Button onPress={onPress} modifiers={[card]}>
      <HStack spacing={12}>
        {icon && <Image systemName={icons[icon] as SymbolName} modifiers={[...strong, accessibilityHidden(true)]} />}
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={strong}>{title}</Text>
          {below && <Text modifiers={[font({ textStyle: "footnote" }), quiet]}>{below}</Text>}
        </VStack>
        <Spacer />
        {!stacked && value && <Text modifiers={[font({ textStyle: "body" }), quiet]}>{value}</Text>}
        {opens && <Image systemName={ends[opens] as SymbolName} modifiers={[font({ textStyle: "footnote", weight: "semibold" }), quiet, accessibilityHidden(true)]} />}
      </HStack>
    </Button>
  );
}
