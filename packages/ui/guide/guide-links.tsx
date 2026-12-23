import { useEffect } from "react";
import { cn } from "../cn";
import { focusRing, touchLink } from "../design/control-classes";

const link = cn(focusRing, touchLink, "rounded-sm no-underline underline-offset-4 hover:text-foreground hover:underline");

function reveal(id: string) {
  const target = document.getElementById(id);
  if (target instanceof HTMLDetailsElement) target.open = true;
  return target;
}

type Links = { links: { id: string; label: string }[]; external: { href: string; label: string } };
export default function GuideLinks({ links, external }: Links) {
  useEffect(() => { reveal(location.hash.slice(1))?.scrollIntoView(); }, []);
  return <div className="guide-links flex flex-wrap gap-x-5 gap-y-3 border-t border-border py-5 text-(--color-text-secondary) sm:text-[13px]/5">
    {links.map(({ id, label }) => <a className={link} key={id} href={"#" + id} onClick={() => reveal(id)}>{label}</a>)}
    <a className={link} target="_blank" rel="noopener" href={external.href}>{external.label}</a>
  </div>;
}
