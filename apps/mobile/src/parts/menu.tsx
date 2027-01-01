import { Button, ControlGroup, Host, HStack, Image, Menu as NativeMenu, Section, Text, Toggle } from "@expo/ui/swift-ui";
import { accessibilityLabel, contentShape, disabled, font, foregroundStyle, frame, lineLimit, menuOrder, padding, shapes } from "@expo/ui/swift-ui/modifiers";
import type { ComponentProps } from "react";
import { spaceStep, typeStep, useColors } from "@/theme";
import { icons, type IconName } from "./icons";

export interface MenuItem {
  /** Tells items with the same title apart. */
  id?: string;
  title: string;
  subtitle?: string;
  icon?: IconName;
  /** A person: the first letter of the title in a circle, in place of an icon. */
  avatar?: boolean;
  /** One choice of several: it has a tick while it is the current one. */
  on?: boolean;
  danger?: boolean;
  /** It is there, but not now. */
  disabled?: boolean;
  onPress: () => void;
}

export interface MenuGroup {
  /** A quiet line above the items. */
  title?: string;
  /** Its titles are short signs, and they stand beside each other. */
  row?: boolean;
  items: MenuItem[];
}

export interface MenuProps {
  /** The text on the button, or what the icon says to a screen reader. */
  label: string;
  icon?: IconName;
  /** The icon is lighter than what is beside it. */
  quiet?: boolean;
  /** Read aloud in place of the label, for example with what the menu holds. */
  about?: string;
  /** A sign beside the label: something here needs the person. Say what in `about`. */
  warning?: boolean;
  /** A longer label ends in "…". */
  maxWidth?: number;
  /** A line or a gap separates the groups. */
  groups: MenuGroup[];
}

type SymbolName = ComponentProps<typeof Image>["systemName"];

/** A button that opens the system's menu. */
export function Menu({ label, icon, quiet, about = label, warning, maxWidth, groups }: MenuProps) {
  const colors = useColors(), ink = foregroundStyle(colors[quiet ? "text-secondary" : "foreground"]);
  return (
    <Host matchContents>
      <NativeMenu
        modifiers={[menuOrder("fixed"), accessibilityLabel(about)]}
        label={(
          <HStack spacing={spaceStep(1.5)} modifiers={[padding({ horizontal: icon ? 0 : spaceStep(3) }), frame({ minWidth: 44, minHeight: 44, maxWidth }), contentShape(shapes.rectangle()), ink, accessibilityLabel(about)]}>
            {icon
              ? <Image systemName={icons[icon] as SymbolName} modifiers={[font({ size: typeStep("lg").fontSize, weight: "medium" })]} />
              : <Text modifiers={[font({ size: typeStep("lg").fontSize, weight: "semibold" }), lineLimit(1)]}>{label}</Text>}
            {warning && <Image systemName={icons.warning as SymbolName} modifiers={[font({ size: typeStep("md").fontSize, weight: "medium" }), foregroundStyle(colors["warning-foreground"])]} />}
            {!icon && <Image systemName={icons.open as SymbolName} modifiers={[font({ size: typeStep("2xs").fontSize, weight: "semibold" })]} />}
          </HStack>
        )}
      >
        <MenuItems groups={groups} />
      </NativeMenu>
    </Host>
  );
}

export const MenuItems = ({ groups }: Pick<MenuProps, "groups">) => groups.map(({ title, row, items }, index) => (
  row ? <ControlGroup key={index}>{items.map(item => <Item key={item.id ?? item.title} {...item} />)}</ControlGroup> : <Section key={index} title={title}>{items.map(item => <Item key={item.id ?? item.title} {...item} />)}</Section>
));

/** The system's menu takes only a symbol. There is one for each Latin letter. */
const letter = (name: string) => /^[a-z]/i.test(name) ? `${name[0]!.toLowerCase()}.circle.fill` : "person.crop.circle.fill";

function Item({ title, subtitle, icon, avatar, on, danger, disabled: off, onPress }: MenuItem) {
  // SwiftUI takes a second text in a menu for the subtitle.
  const texts = [<Text key="title">{title}</Text>, ...(subtitle ? [<Text key="subtitle">{subtitle}</Text>] : [])];
  if (on !== undefined) return <Toggle isOn={on} onIsOnChange={onPress}>{texts}</Toggle>;
  const symbol = (avatar ? letter(title) : icon && icons[icon]) as SymbolName | undefined;
  const how = { role: danger ? "destructive" as const : "default" as const, modifiers: off ? [disabled()] : [], onPress };
  if (!subtitle) return <Button {...how} label={title} systemImage={symbol} />;
  return <Button {...how}>{[...texts, ...(symbol ? [<Image key="icon" systemName={symbol} />] : [])]}</Button>;
}
