import { FieldGroup, Icon, ListItem, RNHostView, Text } from "@expo/ui";
import { Box, LazyColumn, Row as ComposeRow } from "@expo/ui/jetpack-compose";
import { clickable, fillMaxSize, fillMaxWidth, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { useState, type ReactElement, type ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { spaceStep, typeStep, useColors, type Colors } from "@/theme";
import type { GroupProps, Row } from "./groups";
import { Host } from "./host";
import { icons } from "./icons";
import { MenuPopup } from "./menu.android";
import { switchItem } from "./switch.android";

export function GroupedPage({ top, children }: { top?: ReactElement; children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  return (
    <Host style={{ flex: 1 }}>
      {/* `FieldGroup` would take our `Group` for a row, so this is its list with the sections in it. */}
      <LazyColumn verticalArrangement={{ spacedBy: spaceStep(6) }} contentPadding={{ start: spaceStep(4), end: spaceStep(4), top: spaceStep(2), bottom: bottom + spaceStep(6) }} modifiers={[fillMaxSize()]}>
        {top && <Box contentAlignment="center" modifiers={[fillMaxWidth()]}><RNHostView matchContents>{top}</RNHostView></Box>}
        {children}
      </LazyColumn>
    </Host>
  );
}

export function Group({ title, footer, rows }: GroupProps) {
  const colors = useColors();
  // A value beside its title leaves large text no room.
  const stacked = useWindowDimensions().fontScale > 1.3;
  /** The row whose menu is open. */
  const [open, setOpen] = useState<string>();
  return (
    <FieldGroup.Section>
      {title && (
        <FieldGroup.SectionHeader>
          <Text textStyle={{ ...typeStep("sm"), fontWeight: "500", color: colors["accent-text"] }} modifiers={[semantics({ heading: true })]}>{title}</Text>
        </FieldGroup.SectionHeader>
      )}
      {/* The section rounds its corners by a row's place, and knows a row only as a `ListItem` of its own. */}
      {rows.map(row => {
        if (!("options" in row)) return listItem(row, colors, stacked);
        const { title, options, chosen, value, subtitle, onChoose } = row, id = row.id ?? title;
        const items = options.map((option, index) => ({ id: String(index), title: option, on: index === chosen, onPress: () => onChoose(index) }));
        return listItem({ id, title, ...(subtitle ? { subtitle } : { value: value ?? options[chosen] }), opens: "choice", onPress: () => setOpen(id) }, colors, stacked,
          <MenuPopup open={open === id} onClose={() => setOpen(undefined)} groups={[{ items }]} />);
      })}
      {footer && (
        <FieldGroup.SectionFooter>
          <Text textStyle={{ ...typeStep("sm"), color: colors["muted-foreground"] }}>{footer}</Text>
        </FieldGroup.SectionFooter>
      )}
    </FieldGroup.Section>
  );
}

function listItem(row: Exclude<Row, { options: string[] }>, colors: Colors, stacked: boolean, menu?: ReactElement) {
  const card = { containerColor: colors.card };
  if ("on" in row) return switchItem(row, colors, row.id ?? row.title);
  const { title, icon, kind, opens, hint, onPress } = row;
  const [subtitle, value] = stacked ? [row.subtitle ?? row.value] : [row.subtitle, row.value];
  const color = kind === "action" ? colors["accent-text"] : kind === "danger" ? colors.destructive : colors.foreground;
  const quiet = colors["muted-foreground"];
  return (
    <ListItem
      key={row.id ?? title}
      colors={card}
      modifiers={onPress && [clickable(onPress), semantics({ role: "button", ...(hint && { contentDescription: `${title}, ${hint}` }) })]}
      leading={row.leading ? <RNHostView matchContents>{row.leading}</RNHostView> : icon && <Icon name={icons[icon]} size={24} color={color} />}
      supportingText={subtitle && <Text textStyle={{ ...typeStep("sm"), color: quiet }}>{subtitle}</Text>}
      trailing={(value || opens === "choice" || opens === "browser") && (
        <ComposeRow verticalAlignment="center" horizontalArrangement={{ spacedBy: spaceStep(2) }}>
          {value && <Text textStyle={{ ...typeStep("base"), color: quiet }}>{value}</Text>}
          {(opens === "choice" || opens === "browser") && <Icon name={opens === "choice" ? icons.choice : icons.external} size={opens === "choice" ? 24 : 20} color={quiet} />}
          {menu}
        </ComposeRow>
      )}
    >
      <Text textStyle={{ ...typeStep("base"), fontWeight: kind === "danger" ? "400" : "500", color }}>{title}</Text>
    </ListItem>
  );
}
