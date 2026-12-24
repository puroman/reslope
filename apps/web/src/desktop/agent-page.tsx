import { ButtonLink, FocusCard } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import type { ShellPage } from "../presentation";

/** Takes the place of `../agent-page.tsx`, which draws the server's own text as HTML. The app opens the link in the browser. */
export function AgentPage({ data }: { data: Extract<ShellPage, { page: "agent-setup" | "agent-reference" }> }) {
  const { t, path } = useUi();
  const setup = data.page === "agent-setup";
  return <FocusCard title={t(setup ? "Setup" : "Full publishing guide")} description={t("This page opens in your browser.")}>
    <ButtonLink variant="primary" href={path(setup ? "/for-agents" : "/for-agents/reference")} target="_blank" rel="noopener">{t("Open in browser")}</ButtonLink>
  </FocusCard>;
}
