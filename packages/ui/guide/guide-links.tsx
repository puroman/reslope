import { useEffect } from "react";

function reveal(id: string) {
  const target = document.getElementById(id);
  if (target instanceof HTMLDetailsElement) target.open = true;
  return target;
}

type Links = { links: { id: string; label: string }[]; external: { href: string; label: string } };
export default function GuideLinks({ links, external }: Links) {
  useEffect(() => { reveal(location.hash.slice(1))?.scrollIntoView(); }, []);
  return <div className="guide-links">
    {links.map(({ id, label }) => <a key={id} href={"#" + id} onClick={() => reveal(id)}>{label}</a>)}
    <a target="_blank" rel="noopener" href={external.href}>{external.label}</a>
  </div>;
}
