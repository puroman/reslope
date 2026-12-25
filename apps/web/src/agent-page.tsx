import { useEffect } from "react";
import { useUi } from "@reslope/ui/runtime";
import SetupGuide, { Downloads } from "@reslope/ui/guide/setup";
import { prose } from "@reslope/ui/guide/classes";
import type { ShellPage } from "./presentation";
import { PageWorkspace } from "./page-workspace";

/** Parts of the older guide that people still have links to. The full guide has them now. */
const MOVED = ["#install-skill", "#connection-help", "#file-limits", "#full-guide"];

export function AgentPage({ data }: { data: Extract<ShellPage, { page: "agent-setup" | "agent-reference" }> }) {
  const { t, path } = useUi();
  const setup = data.page === "agent-setup";
  useEffect(() => {
    if (setup && MOVED.includes(window.location.hash)) window.location.replace(path("/for-agents/reference") + window.location.hash);
  }, [setup, path]);
  return <PageWorkspace title={t(setup ? "Connect an agent" : "Full publishing guide")} account={data.account}>
    {setup ? <SetupGuide base={data.base} /> : <div className="mx-auto max-w-[49rem] px-6 pt-5 pb-16 max-sm:px-4">
      <article className={prose} dangerouslySetInnerHTML={{ __html: data.html }} />
      <Downloads base={data.base} />
    </div>}
  </PageWorkspace>;
}
