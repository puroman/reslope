import { Maximize2 } from "lucide-react";
import { ButtonLink, Tooltip } from "../design";
import { useUi } from "../runtime";

/** Opens the artifact by itself in a new tab. */
export default function ImmersivePreview({ href }: { href: string }) {
  const { t, path } = useUi();
  return <Tooltip label={t("Open a pure preview in a new tab, without the toolbar")}>
    <ButtonLink variant="ghost" size="sm" iconOnly className="header-immersive" href={path(href)} target="_blank" rel="noopener noreferrer"
      aria-label={t("Immersive preview (opens in a new tab)")}><Maximize2 size={16} aria-hidden="true" /></ButtonLink>
  </Tooltip>;
}
