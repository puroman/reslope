import { Icon } from "@expo/ui";
import { Box, DropdownMenuGroup, DropdownMenuItem, DropdownMenuPopup, IconButton, Row, SelectableDropdownMenuItem, Spacer, Text, TextButton } from "@expo/ui/jetpack-compose";
import { height, padding, size } from "@expo/ui/jetpack-compose/modifiers";
import { Fragment, useState } from "react";
import { useColors, type Colors } from "@/theme";
import { Host } from "./host";
import { icons } from "./icons";
import type { MenuItem, MenuProps } from "./menu";

const body = { fontSize: 16, lineHeight: 24 };
const small = { fontSize: 14, lineHeight: 20 };

export function Menu({ label, icon, groups }: MenuProps) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <Host matchContents>
      <Box>
        {icon ? (
          <IconButton onClick={() => setOpen(true)}><Icon name={icons[icon]} size={24} color={colors.foreground} accessibilityLabel={label} /></IconButton>
        ) : (
          <TextButton onClick={() => setOpen(true)}>
            <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 4 }}>
              <Text color={colors.foreground} style={{ fontSize: 22, lineHeight: 28 }}>{label}</Text>
              <Icon name={icons.open} size={24} color={colors["text-secondary"]} />
            </Row>
          </TextButton>
        )}
        <MenuPopup groups={groups} open={open} onClose={() => setOpen(false)} />
      </Box>
    </Host>
  );
}

/** The menu itself, for a button in the same `Box`. */
export function MenuPopup({ groups, open, onClose }: Pick<MenuProps, "groups"> & { open: boolean; onClose: () => void }) {
  const colors = useColors();
  return (
    <DropdownMenuPopup expanded={open} onDismissRequest={onClose}>
      {groups.map(({ title, items }, index) => (
        <Fragment key={index}>
          {index > 0 && <Spacer modifiers={[height(2)]} />}
          <DropdownMenuGroup shapes={{ index, count: groups.length }} containerColor={colors.tone}>
            {/* Material's own label for a group is not in `@expo/ui`. */}
            {title && <Text color={colors["text-secondary"]} style={small} modifiers={[padding(16, 12, 16, 8)]}>{title}</Text>}
            {items.map((item, place) => menuItem(item, { index: place, count: items.length }, colors, onClose))}
          </DropdownMenuGroup>
        </Fragment>
      ))}
    </DropdownMenuPopup>
  );
}

function menuItem({ id, title, subtitle, icon, on, danger, onPress }: MenuItem, shape: { index: number; count: number }, colors: Colors, close: () => void) {
  const color = danger ? colors.destructive : colors.foreground;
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
    <DropdownMenuItem key={id ?? title} shape={shape} onClick={onClick}>
      <DropdownMenuItem.Text>{name}</DropdownMenuItem.Text>
      {second && <DropdownMenuItem.SupportingText>{second}</DropdownMenuItem.SupportingText>}
      {icon && <DropdownMenuItem.LeadingIcon><Icon name={icons[icon]} size={24} color={color} /></DropdownMenuItem.LeadingIcon>}
    </DropdownMenuItem>
  );
}
