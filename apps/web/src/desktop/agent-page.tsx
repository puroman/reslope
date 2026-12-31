import { useUi } from "@reslope/ui/runtime";
import { PageWorkspace } from "../page-workspace";
import type { ShellPage } from "../presentation";
import { OpenInBrowser } from "./open-in-browser";

/** Takes the place of `../agent-page.tsx`, which draws the server's own text as HTML. The app opens the link in the browser. */
export function AgentPage({ data }: { data: Extract<ShellPage, { page: "agent-setup" | "agent-reference" }> }) {
  const { t } = useUi();
  const setup = data.page === "agent-setup";
  const title = t(setup ? "Connect an agent" : "Full publishing guide");
  return <PageWorkspace title={title} account={data.account} instance={data.instance}>
    <OpenInBrowser title={title} href={setup ? "/for-agents" : "/for-agents/reference"} />
  </PageWorkspace>;
}
