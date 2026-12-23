import { Fragment, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronUp, Ellipsis } from "lucide-react";
import { NavButton, NavGroup } from "../design/nav-item";
import { useUi } from "../runtime";

export const RAIL_GROUP_LIMIT = 5;
const storageKey = (id: string) => `reslope:rail-folded:${id}`;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => { listeners.delete(listener); window.removeEventListener("storage", listener); };
}
const memory = new Map<string, boolean>();
function readFolded(id: string): boolean {
  try { return localStorage.getItem(storageKey(id)) === "1"; } catch { return memory.get(id) ?? false; }
}

export function RailGroup({ id, label, actions, items, limit, footer }: {
  id: string;
  label: string;
  actions?: ReactNode;
  items: readonly { key: string; node: ReactNode; active?: boolean }[];
  limit?: number;
  footer?: ReactNode;
}) {
  const { t } = useUi();
  const folded = useSyncExternalStore(subscribe, () => readFolded(id), () => false);
  const [expanded, setExpanded] = useState(false);
  const toggle = () => {
    try { if (!folded) localStorage.setItem(storageKey(id), "1"); else localStorage.removeItem(storageKey(id)); } catch { memory.set(id, !folded); }
    listeners.forEach((listener) => listener());
  };
  const bodyId = `rail-group-${id}`;
  const visible = folded
    ? items.filter((item) => item.active)
    : expanded || limit === undefined ? items : items.filter((item, i) => i < limit || item.active);
  const hidden = folded ? 0 : items.length - visible.length;
  if (!items.length && !footer) return null;
  return (
    <NavGroup id={bodyId} heading={label} actions={actions} folded={folded} onToggleFold={toggle}>
      {visible.map((item) => <Fragment key={item.key}>{item.node}</Fragment>)}
      {hidden > 0 && <NavButton className="text-muted-foreground" icon={<Ellipsis />} onClick={() => setExpanded(true)}>{t("Show {count} more", { count: hidden })}</NavButton>}
      {expanded && limit !== undefined && items.length > limit && <NavButton className="text-muted-foreground" icon={<ChevronUp />} onClick={() => setExpanded(false)}>{t("Show less")}</NavButton>}
      {footer}
    </NavGroup>
  );
}
