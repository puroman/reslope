import { useUi } from "@reslope/ui/runtime";
import SetupGuide from "@reslope/ui/guide/setup";
import Connection from "@reslope/ui/guide/connection";
import { touchLink } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import { guidePage, guideTitle, prose } from "@reslope/ui/guide/classes";
import type { ShellPage } from "./presentation";

export function AgentPage({ data }: { data: Extract<ShellPage, { page: "agent-setup" | "agent-reference" }> }) {
  const { t, path } = useUi();
  const { account } = data;
  return data.page === "agent-reference"
        ? <div className={cn(guidePage, "sm:pt-8")}><a className={cn(touchLink, "text-(--color-text-secondary) underline-offset-4 hover:text-foreground")} href={path("/for-agents")}>{t("Agent guide")}</a>
            <h1 className={cn(guideTitle, "mt-2 mb-8")}>{t("Full publishing guide")}</h1>
            <article className={prose} dangerouslySetInnerHTML={{ __html: data.html }} />
          </div>
        : <SetupGuide base={data.base}><Connection base={data.base} oidcEnabled={account.oidcEnabled}
            dcrEnabled={data.dcrEnabled} signedIn={Boolean(account.user)} /></SetupGuide>;
}
