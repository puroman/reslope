import { useEffect } from "react";
import type { Rail } from "../sidebar-controls";

export type { Rail };

/**
 * Takes the place of `../sidebar-controls.tsx`. The app's strip has the name of the server and the button, so this draws nothing. The app reads the
 * mark, and it sends the event when somebody presses the button.
 */
export function SidebarBrand({ rail: { expanded, toggleRail } }: { rail: Rail }) {
  useEffect(() => { document.documentElement.dataset.sidebar = expanded ? "open" : "closed"; }, [expanded]);
  // Without a sidebar there is no mark.
  useEffect(() => () => { delete document.documentElement.dataset.sidebar; }, []);
  useEffect(() => {
    window.addEventListener("reslope:toggle-sidebar", toggleRail);
    return () => window.removeEventListener("reslope:toggle-sidebar", toggleRail);
  }, [toggleRail]);
  return null;
}

export const SidebarToggle = () => null;
