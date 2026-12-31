import type { HeaderMenu } from "./header-menu";
import { IconMenu } from "./menu.android";

/** The app's own menu: the router's gives what is chosen a color of Material's and draws no titles. */
export function headerMenu({ icon, label, items, also }: HeaderMenu, ink?: string) {
  const more = also?.more;
  return items.length > 0 && <IconMenu key={label} icon={icon} about={label} color={ink} scrolls groups={[{ items },
    ...also ? [{ title: also.title, items: [...also.items, ...more ? [{ title: more.title, icon: more.icon, more: more.items }] : []] }] : []]} />;
}
