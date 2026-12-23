import { useUi } from "../runtime";

/** The heading of the column with buttons. Hidden text is positioned, so without its own frame it would widen the page past the scrolling table. */
export function ActionsHeading() {
  const { t } = useUi();
  return <span className="relative block"><span className="sr-only">{t("Actions")}</span></span>;
}
