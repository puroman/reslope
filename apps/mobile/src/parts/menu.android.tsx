import { Icon } from "@expo/ui";
import { Box, DropdownMenuGroup, DropdownMenuItem, DropdownMenuPopup, IconButton, Row, SelectableDropdownMenuItem, Shape, Spacer, Text, TextButton } from "@expo/ui/jetpack-compose";
import { background, clickable, clip, height, IntrinsicSize, padding, semantics, Shapes, size, toggleable, weight, width } from "@expo/ui/jetpack-compose/modifiers";
import { Fragment, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useColors, type Colors } from "@/theme";
import { Host } from "./host";
import { icons } from "./icons";
import type { MenuItem, MenuProps } from "./menu";

const body = { fontSize: 16, lineHeight: 24 };
/** Material's strength for what is there, but not now. */
export const faint = (color: string) => `${color}61`;
const small = { fontSize: 14, lineHeight: 20 };
const corners = { topStart: 8, topEnd: 8, bottomStart: 8, bottomEnd: 8 };

export function Menu({ label, icon, about = label, warning, maxWidth, groups }: MenuProps) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const menu = (
    <Host {...(maxWidth ? { fitContents: true } : { matchContents: true })}>
      <Box>
        {icon ? (
          <IconButton onClick={() => setOpen(true)}><Icon name={icons[icon]} size={24} color={colors.foreground} accessibilityLabel={about} /></IconButton>
        ) : (
          // The name begins on the same line as the page below, so all of the button's space is behind it. Round ends would cut into the name.
          <TextButton onClick={() => setOpen(true)} modifiers={[semantics({ contentDescription: about })]} contentPadding={{ start: 0, end: 24 }}
            shape={Shape.RoundedCorner({ cornerRadii: corners })}>
            {/* As wide as it wants to be, and then the text gives way, not the arrow. */}
            <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 4 }} modifiers={[width(IntrinsicSize.Max)]}>
              <Text color={colors.foreground} style={{ fontSize: 22, lineHeight: 28 }} maxLines={1} overflow="ellipsis" modifiers={[weight(1)]}>{label}</Text>
              {warning && <Icon name={icons.warning} size={20} color={colors["warning-foreground"]} />}
              <Icon name={icons.open} size={24} color={colors["text-secondary"]} />
            </Row>
          </TextButton>
        )}
        <MenuPopup groups={groups} open={open} onClose={() => setOpen(false)} />
      </Box>
    </Host>
  );
  return maxWidth ? <View style={{ maxWidth }}>{menu}</View> : menu;
}

/** The menu itself, for a button in the same `Box`. */
export function MenuPopup({ groups, open, onClose }: Pick<MenuProps, "groups"> & { open: boolean; onClose: () => void }) {
  const colors = useColors(), { width: screen } = useWindowDimensions();
  return (
    <DropdownMenuPopup expanded={open} onDismissRequest={onClose}>
      {groups.map(({ title, row, items }, index) => (
        <Fragment key={index}>
          {index > 0 && <Spacer modifiers={[height(2)]} />}
          <DropdownMenuGroup shapes={{ index, count: groups.length }} containerColor={colors.tone}>
            {/* Material's own label for a group is not in `@expo/ui`. */}
            {title && <Text color={colors["text-secondary"]} style={small} modifiers={[padding(16, 12, 16, 8)]}>{title}</Text>}
            {row ? <Row modifiers={[padding(8, 4, 8, 4)]}>{items.map(item => sign(item, Math.min(44, (screen - 32) / items.length), colors, onClose))}</Row> : items.map((item, place) => menuItem(item, { index: place, count: items.length }, colors, onClose))}
          </DropdownMenuGroup>
        </Fragment>
      ))}
    </DropdownMenuPopup>
  );
}

/** All of a row have room, also on a narrow screen. */
const sign = ({ id, title, icon, on, onPress }: MenuItem, wide: number, colors: Colors, close: () => void) => {
  const press = () => { close(); onPress(); };
  return (
    <Box key={id ?? title} contentAlignment="center" modifiers={[size(wide, 48), on === undefined ? clickable(press) : toggleable(on, press), semantics({ contentDescription: title, ...(on === undefined && { role: "button" }) })]}>
      <Box contentAlignment="center" modifiers={[size(Math.min(40, wide), 40), clip(Shapes.Circle), ...(on ? [background(colors["bg-active"])] : [])]}>{icon ? <Icon name={icons[icon]} size={24} color={colors["text-secondary"]} /> : <Text style={{ fontSize: 22 }}>{title}</Text>}</Box>
    </Box>
  );
};

function menuItem({ id, title, subtitle, icon, avatar, on, danger, disabled, onPress }: MenuItem, shape: { index: number; count: number }, colors: Colors, close: () => void) {
  const color = danger ? colors.destructive : disabled ? faint(colors.foreground) : colors.foreground;
  const name = <Text color={color} style={body}>{title}</Text>;
  const second = subtitle && <Text color={colors["text-secondary"]} style={small}>{subtitle}</Text>;
  const onClick = () => { close(); onPress(); };
  if (on !== undefined) {
    return (
      <SelectableDropdownMenuItem key={id ?? title} selected={on} shapes={shape} onClick={onClick} colors={{ containerColor: colors.tone, selectedContainerColor: colors["bg-active"] }}>
        <SelectableDropdownMenuItem.Text>{name}</SelectableDropdownMenuItem.Text>
        {second && <SelectableDropdownMenuItem.SupportingText>{second}</SelectableDropdownMenuItem.SupportingText>}
        <SelectableDropdownMenuItem.LeadingIcon><Spacer modifiers={[size(24, 24)]} /></SelectableDropdownMenuItem.LeadingIcon>
        <SelectableDropdownMenuItem.SelectedLeadingIcon><Icon name={icons.check} size={24} color={color} /></SelectableDropdownMenuItem.SelectedLeadingIcon>
      </SelectableDropdownMenuItem>
    );
  }
  return (
    // Without a name of its own, a screen reader would begin with the letter in the circle.
    <DropdownMenuItem key={id ?? title} enabled={!disabled} shape={shape} onClick={onClick} modifiers={avatar ? [semantics({ contentDescription: [title, subtitle].filter(Boolean).join(", ") })] : undefined}>
      <DropdownMenuItem.Text>{name}</DropdownMenuItem.Text>
      {second && <DropdownMenuItem.SupportingText>{second}</DropdownMenuItem.SupportingText>}
      {avatar && (
        <DropdownMenuItem.LeadingIcon>
          <Box contentAlignment="center" modifiers={[size(34, 34), clip(Shapes.Circle), background(colors["avatar-2"])]}>
            <Text color={colors["on-avatar"]} style={{ fontSize: 14, fontWeight: "500" }}>{[...title][0]?.toUpperCase()}</Text>
          </Box>
        </DropdownMenuItem.LeadingIcon>
      )}
      {icon && <DropdownMenuItem.LeadingIcon><Icon name={icons[icon]} size={24} color={icon === "warning" ? colors["warning-foreground"] : color} /></DropdownMenuItem.LeadingIcon>}
    </DropdownMenuItem>
  );
}
