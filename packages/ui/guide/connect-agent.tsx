import { Plug } from "lucide-react";
import { ButtonLink } from "../design/button";
import { NavItem } from "../design/nav-item";
import { useUi } from "../runtime";

/** The way to the agent guide, in the sidebar and under a sign-in. One component, so that the desktop build can open it elsewhere. */
export function ConnectAgent({ place, current }: { place: "sidebar" | "sign-in"; current?: boolean }) {
  const { t, path } = useUi();
  const link = { href: path("/for-agents"), children: t("Connect an agent") };
  return place === "sidebar" ? <NavItem {...link} icon={<Plug />} aria-current={current ? "page" : undefined} /> : <ButtonLink {...link} variant="ghost" size="lg" />;
}
