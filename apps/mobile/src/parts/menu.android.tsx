import { Icon } from "@expo/ui";
import { Box, DropdownMenuGroup, DropdownMenuItem, DropdownMenuPopup, IconButton, Row, SelectableDropdownMenuItem, Shape as Outline, Spacer, Text, TextButton } from "@expo/ui/jetpack-compose";
import { background, clickable, clip, height, IntrinsicSize, padding, semantics, Shapes, size, toggleable, verticalScroll, weight, width } from "@expo/ui/jetpack-compose/modifiers";
import { Fragment, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { corner, spaceStep, typeStep, useColors, type Colors } from "@/theme";
import { Host } from "./host";
import { icons, type IconName } from "./icons";
import type { MenuGroup, MenuItem, MenuProps } from "./menu";

interface Shape { index: number; count: number }
/** Material's strength for what is there, but not now. */
export const faint = (color: string) => `${color}61`;

export function Menu({ label, icon, about = label, warning, maxWidth, groups }: MenuProps) {
  const colors = useColors(), round = corner("lg");
  const [open, setOpen] = useState(false);
  const menu = (
    <Host {...(maxWidth ? { fitContents: true } : { matchContents: true })}>
      {icon ? <IconMenu {...{ icon, about, groups }} /> : <Box>
        {/* The name begins on the same line as the page below, so all of the button's space is behind it. Round ends would cut into the name. */}
          <TextButton onClick={() => setOpen(true)} modifiers={[semantics({ contentDescription: about })]} contentPadding={{ start: 0, end: 24 }}
            shape={Outline.RoundedCorner({ cornerRadii: { topStart: round, topEnd: round, bottomStart: round, bottomEnd: round } })}>
            {/* As wide as it wants to be, and then the text gives way, not the arrow. */}
            <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: spaceStep(1) }} modifiers={[width(IntrinsicSize.Max)]}>
              <Text color={colors.foreground} style={typeStep("sheet-title")} maxLines={1} overflow="ellipsis" modifiers={[weight(1)]}>{label}</Text>
              {warning && <Icon name={icons.warning} size={20} color={colors["warning-foreground"]} />}
              <Icon name={icons.open} size={24} color={colors["text-secondary"]} />
            </Row>
          </TextButton>
        <MenuPopup groups={groups} open={open} onClose={() => setOpen(false)} />
      </Box>}
    </Host>
  );
  return maxWidth ? <View style={{ maxWidth }}>{menu}</View> : menu;
}

/** An icon that opens a menu, among other parts of Compose. */
export function IconMenu({ icon, about, color, scrolls, groups }: { icon: IconName; about: string; color?: string; scrolls?: boolean; groups: Group[] }) {
  const { foreground } = useColors(), [open, setOpen] = useState(false);
  return (
    <Box>
      <IconButton onClick={() => setOpen(true)}><Icon name={icons[icon]} size={24} color={color ?? foreground} accessibilityLabel={about} /></IconButton>
      <MenuPopup groups={groups} open={open} scrolls={scrolls} onClose={() => setOpen(false)} />
    </Box>
  );
}

/** One that opens a menu of its own beside it. */
interface Submenu extends Pick<MenuItem, "title" | "icon"> { more: MenuItem[] }
interface Group extends Omit<MenuGroup, "items"> { items: (MenuItem | Submenu)[] }

/** The menu itself, for a button in the same `Box`. One that can be higher than the window `scrolls`, and loses the shadow below it. */
export function MenuPopup({ groups, open, beside, scrolls, onClose }: { groups: Group[]; open: boolean; beside?: boolean; scrolls?: boolean; onClose: () => void }) {
  const colors = useColors(), { width: screen } = useWindowDimensions();
  return (
    <DropdownMenuPopup expanded={open} onDismissRequest={onClose} modifiers={scrolls ? [verticalScroll()] : undefined} {...(beside && { anchorPosition: "end" })}>
      {groups.map(({ title, row, items }, index) => (
        <Fragment key={index}>
          {index > 0 && <Spacer modifiers={[height(2)]} />}
          <DropdownMenuGroup shapes={{ index, count: groups.length }} containerColor={colors.tone}>
            {/* Material's own label for a group is not in `@expo/ui`. */}
            {title && <Text color={colors["text-secondary"]} style={typeStep("sm")} modifiers={[padding(spaceStep(4), spaceStep(3), spaceStep(4), spaceStep(2))]}>{title}</Text>}
            {row ? <Row modifiers={[padding(spaceStep(2), spaceStep(1), spaceStep(2), spaceStep(1))]}>{items.map(item => "more" in item ? null : sign(item, Math.min(44, (screen - 32) / items.length), colors, onClose))}</Row> : items.map((item, index) => {
              const shape = { index, count: items.length };
              return "more" in item ? <More key={item.title} {...item} shape={shape} onClose={onClose} /> : menuItem(item, shape, colors, onClose);
            })}
          </DropdownMenuGroup>
        </Fragment>
      ))}
    </DropdownMenuPopup>
  );
}

function More({ title, icon, more, shape, onClose }: Submenu & { shape: Shape; onClose: () => void }) {
  const colors = useColors(), [open, setOpen] = useState(false);
  return (
    <Box>
      <DropdownMenuItem shape={shape} onClick={() => setOpen(true)}>
        <DropdownMenuItem.Text><Text color={colors.foreground} style={typeStep("base")}>{title}</Text></DropdownMenuItem.Text>
        {icon && <DropdownMenuItem.LeadingIcon><Icon name={icons[icon]} size={24} color={colors.foreground} /></DropdownMenuItem.LeadingIcon>}
        <DropdownMenuItem.TrailingIcon><Icon name={icons.forward} size={24} color={colors["text-secondary"]} /></DropdownMenuItem.TrailingIcon>
      </DropdownMenuItem>
      {/* A choice closes both. */}
      <MenuPopup beside scrolls open={open} onClose={() => setOpen(false)} groups={[{ items: more.map(item => ({ ...item, onPress: () => { onClose(); item.onPress(); } })) }]} />
    </Box>
  );
}

/** All of a row have room, also on a narrow screen. */
const sign = ({ id, title, icon, on, onPress }: MenuItem, wide: number, colors: Colors, close: () => void) => {
  const press = () => { close(); onPress(); };
  return (
    <Box key={id ?? title} contentAlignment="center" modifiers={[size(wide, 48), on === undefined ? clickable(press) : toggleable(on, press), semantics({ contentDescription: title, ...(on === undefined && { role: "button" }) })]}>
      <Box contentAlignment="center" modifiers={[size(Math.min(40, wide), 40), clip(Shapes.Circle), ...(on ? [background(colors["bg-active"])] : [])]}>{icon ? <Icon name={icons[icon]} size={24} color={colors["text-secondary"]} /> : <Text style={{ fontSize: typeStep("sheet-title").fontSize }}>{title}</Text>}</Box>
    </Box>
  );
};

function menuItem({ id, title, subtitle, icon, avatar, on, danger, disabled, onPress }: MenuItem, shape: Shape, colors: Colors, close: () => void) {
  const color = danger ? colors.destructive : disabled ? faint(colors.foreground) : colors.foreground;
  const name = <Text color={color} style={typeStep("base")}>{title}</Text>;
  const second = subtitle && <Text color={colors["text-secondary"]} style={typeStep("sm")}>{subtitle}</Text>;
  const onClick = () => { close(); onPress(); };
  if (on !== undefined) {
    return (
      <SelectableDropdownMenuItem key={id ?? title} selected={on} shapes={shape} onClick={onClick} colors={{ containerColor: colors.tone, selectedContainerColor: colors["bg-active"] }}>
        <SelectableDropdownMenuItem.Text>{name}</SelectableDropdownMenuItem.Text>
        {second && <SelectableDropdownMenuItem.SupportingText>{second}</SelectableDropdownMenuItem.SupportingText>}
        <SelectableDropdownMenuItem.LeadingIcon>{icon ? <Icon name={icons[icon]} size={24} color={color} /> : <Spacer modifiers={[size(24, 24)]} />}</SelectableDropdownMenuItem.LeadingIcon>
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
            <Text color={colors["on-avatar"]} style={{ fontSize: typeStep("sm").fontSize, fontWeight: "500" }}>{[...title][0]?.toUpperCase()}</Text>
          </Box>
        </DropdownMenuItem.LeadingIcon>
      )}
      {icon && <DropdownMenuItem.LeadingIcon><Icon name={icons[icon]} size={24} color={icon === "warning" ? colors["warning-foreground"] : color} /></DropdownMenuItem.LeadingIcon>}
    </DropdownMenuItem>
  );
}
