import { agentRecovery } from "@reslope/contracts/agent-recovery";
import { createContext, useContext, type ReactNode } from "react";
import { translator } from "../i18n";
import { pageTitle } from "../page-title";
import type { ShellPage } from "../presentation";

export const DocumentContext = createContext<{ basename: string; publicBase: string } | null>(null);

/** Takes the place of `../document.tsx`. The shipped `index.html` has the rest of the head, and nothing here is for search engines. */
export function Document({ data, children }: { data: ShellPage; children: ReactNode }) {
  const state = useContext(DocumentContext);
  if (!state) throw new Error("Missing document state");
  const t = translator(data.locale);
  // Their forms need an Origin header, which `no-referrer` would empty.
  const sendsForm = data.page === "authorize" || data.page === "activate" || (data.page === "share" && data.share.kind === "passcode");
  return <>
    <title>{pageTitle(data, t)}</title>
    {sendsForm && <meta name="referrer" content="same-origin" />}
    {children}
    {data.errorStatus && <aside className="container">
      <h2>{t("Agent access")}</h2>
      <p>{agentRecovery(state.publicBase, data.errorStatus, t)}</p>
    </aside>}
  </>;
}
