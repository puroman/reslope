import { useUi } from "@reslope/ui/runtime";
import SetupGuide, { Downloads } from "@reslope/ui/guide/setup";
import { prose } from "@reslope/ui/guide/classes";
import type { ShellPage } from "./presentation";
import { PageWorkspace } from "./page-workspace";

export function AgentPage({ data }: { data: Extract<ShellPage, { page: "agent-setup" | "agent-reference" }> }) {
  const { t } = useUi();
  const setup = data.page === "agent-setup";
  return <PageWorkspace title={t(setup ? "Connect an agent" : "Full publishing guide")} account={data.account}>
    {setup ? <SetupGuide base={data.base} /> : <div className="mx-auto max-w-[49rem] px-6 pt-5 pb-16 max-sm:px-4">
      <article className={prose} dangerouslySetInnerHTML={{ __html: data.html }} />
      <Downloads base={data.base} />
    </div>}
  </PageWorkspace>;
}
