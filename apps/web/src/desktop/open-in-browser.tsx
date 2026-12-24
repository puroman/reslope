import { ButtonLink, FocusCard } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";

/** What the app shows in place of a page that stays in the browser. */
export function OpenInBrowser({ title, href }: { title: string; href: string }) {
  const { t, path } = useUi();
  return <FocusCard title={title} description={t("This page opens in your browser.")}>
    <ButtonLink variant="primary" href={path(href)} target="_blank" rel="noopener">{t("Open in browser")}</ButtonLink>
  </FocusCard>;
}
