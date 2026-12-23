import { Hash } from "lucide-react";
import { Chip } from "../design/chip";
import { Count } from "../design/count";
import { NavButton } from "../design/nav-item";
import { Pressable } from "../design/pressable";
import { useUi } from "../runtime";
import { RAIL_GROUP_LIMIT, RailGroup } from "./rail-group";
import { orderTags, splitTag } from "@reslope/contracts/tag-format";
import "./feed.css";

export function TagRail({ groups, counts, active, onToggle }: {
  groups: readonly { name: string; label: string }[];
  counts: readonly { tag: string; count: number }[];
  active: readonly string[];
  onToggle: (tag: string) => void;
}) {
  const { t } = useUi();
  const names = groups.map((group) => group.name);
  const all = [...counts, ...active.filter((tag) => !counts.some((c) => c.tag === tag)).map((tag) => ({ tag, count: 0 }))];
  const sections = [
    ...groups.map((group) => ({ key: `tag-${group.name}`, label: t(group.label), items: all.filter((c) => splitTag(c.tag, names).group === group.name) })),
    { key: "tags", label: t("Tags"), items: all.filter((c) => splitTag(c.tag, names).group === null) },
  ].filter((section) => section.items.length > 0);
  return <>{sections.map((section) => (
    <RailGroup key={section.key} id={section.key} label={section.label} limit={RAIL_GROUP_LIMIT} items={section.items.map(({ tag, count }) => {
      const { value } = splitTag(tag, names);
      return {
        key: tag,
        active: active.includes(tag),
        node: (
          <NavButton current={active.includes(tag)} title={tag} icon={<Hash />}
            trailing={<Count>{count}</Count>} onClick={() => onToggle(tag)}>{value}</NavButton>
        ),
      };
    })} />
  ))}</>;
}

export function TagChips({ tags, groups, onSelect, limit = 4, quiet = false }: {
  tags: readonly string[];
  groups: readonly string[];
  onSelect?: (tag: string) => void;
  limit?: number;
  quiet?: boolean;
}) {
  if (!tags.length) return null;
  const shown = orderTags(tags, groups).slice(0, limit);
  if (quiet) return (
    <span className="lib-tags" data-quiet>
      {shown.map((tag) => {
        const { group, value } = splitTag(tag, groups);
        const text = group ? value : `#${value}`;
        return onSelect
          ? <Pressable key={tag} className="lib-tag" title={tag} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSelect(tag); }}>{text}</Pressable>
          : <span key={tag} className="lib-tag" title={tag}>{text}</span>;
      })}
      {tags.length > shown.length && <span className="lib-tag">+{tags.length - shown.length}</span>}
    </span>
  );
  return (
    <span className="lib-tags">
      {shown.map((tag) => {
        const { group, value } = splitTag(tag, groups);
        const text = group ? value : `#${value}`;
        return onSelect
          ? <Pressable key={tag} title={tag} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSelect(tag); }}><Chip>{text}</Chip></Pressable>
          : <Chip key={tag} title={tag}>{text}</Chip>;
      })}
      {tags.length > shown.length && <Chip>+{tags.length - shown.length}</Chip>}
    </span>
  );
}
