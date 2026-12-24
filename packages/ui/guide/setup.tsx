import type { ReactNode } from "react";
import { installCommands } from "@reslope/contracts/install-commands";
import { guideAddress } from "./agent-prompt";
import GuideLinks from "./guide-links";
import CommandBlock from "./command-block";
import { ChevronDown } from "lucide-react";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { disclosure } from "../sharing/classes";
import { touchLink } from "../design/control-classes";
import BookmarkletLink from "../upload/bookmarklet-link";
import { guidePage, guideTitle } from "./classes";

const section = "border-t border-border py-3 [&>p]:mt-3 [&>p]:mb-0 [&>p]:text-(--color-text-secondary) [&>.command]:mt-3";
const heading = cn(disclosure, "text-base/6 font-medium sm:text-sm/5");

function Downloads({ base }: { base: string }) {
  const { t } = useUi();
  const commands = installCommands(base);
  const download = (name: keyof typeof commands, file: string, label: string) => <>
    <p><a className={touchLink} href={`${base}/for-agents/${file}`}>{label}</a></p>
    <CommandBlock copyLabel={t("Copy command")} command={commands[name]} />
  </>;
  return <details className={section} id="install-skill">
    <summary className={heading}>{t("Install the skill or rules")}<ChevronDown size={14} aria-hidden="true" /></summary><p>{t("Each file is generated for this deployment and includes its agent policy and skill_version; download it again when the version changes.")}</p>
    {download("claude", "skill.zip", t("Claude Code skill"))}
    {download("codex", "skill.zip", t("Codex skill (~/.agents/skills)"))}
    {download("agents", "AGENTS.md", t("AGENTS.md block (add to a repository)"))}
    {download("cursor", "cursor-rule.mdc", t("Cursor rule"))}
    <p>{t("MCP clients that support skills load it from the server as skill://reslope/SKILL.md.")}</p>
  </details>;
}

function BrowserPublishing() {
  const { t } = useUi();
  return <section className="publish-bookmark my-6 flex items-center justify-between gap-6 rounded-xl border border-border bg-card p-5 shadow-(--shadow-xs)" aria-labelledby="publish-bookmark">
    <div>
      <h2 id="publish-bookmark" className="m-0 text-base/6 font-semibold">{t("Publish a page from your browser")}</h2>
      <p className="m-0 text-(--color-text-secondary) max-sm:hidden">{t("Drag this button to your bookmarks bar. Then click it on any page, such as an HTML report on your computer, to publish a copy.")}</p>
      <p className="m-0 text-(--color-text-secondary) sm:hidden">{t("This needs a computer: open Setup there and drag the button to the bookmarks bar.")}</p>
    </div>
    {/* A phone has no bookmarks bar. */}
    <div className="flex-none max-sm:hidden"><BookmarkletLink /></div>
  </section>;
}

export default function SetupGuide({ children, base }: { children: ReactNode; base: string }) {
  const { path, t } = useUi();
  const destinations = [
    { id: "connection-help", label: t("Authentication and troubleshooting ↓") }, { id: "install-skill", label: t("Install the skill or rules ↓") },
    { id: "full-guide", label: t("Full publishing guide ↓") }, { id: "file-limits", label: t("Supported files and limits ↓") },
  ];
  return <div className={guidePage}>
    <h1 className={cn(guideTitle, "text-center")}>{t("Let agents publish, find and update work")}</h1><p className="mt-3 mb-8 text-center text-(--color-text-secondary) sm:text-base/6">{t("Choose one way to connect the tools you already use.")}</p>
    {children}
    <BrowserPublishing />
    <GuideLinks links={destinations} external={{ label: t("Machine-readable guide ↗"), href: guideAddress(base) }} />
    <details className={section} id="connection-help">
      <summary className={heading}>{t("Authentication and troubleshooting")}<ChevronDown size={14} aria-hidden="true" /></summary>
      {[
        t("CLI and remote MCP use the same Bearer credentials and account permissions. Configure each client separately. Operator tokens have broad privileges; remote MCP requires authentication for every request."),
        t("In CLI, an environment token overrides a saved token. Check the server address and stale RESLOPE_TOKEN when authentication fails. CLI logout removes local credentials; revoke a personal token on your Account page to stop its use by every client."),
        t("A cloud agent cannot reach localhost on your computer. Use a server address reachable from the agent. The browser cannot detect whether the CLI is installed or connected on another machine."),
        t("CLI and MCP create private artifacts by default. To share the main link, explicitly enable link access. Independent links are an advanced option; existing access rules stay unchanged."),
      ].map(text => <p key={text}>{text}</p>)}
    </details>
    <Downloads base={base} />
    <details className={section} id="file-limits"><summary className={heading}>{t("Supported files and limits")}<ChevronDown size={14} aria-hidden="true" /></summary><p>{t("HTML, folders, ZIP, PDF and Office documents. Sizes, formats and what a hosted page may do at runtime are set out in the full guide below.")}</p></details>
    <p id="full-guide" className="m-0 border-t border-border py-5"><a className={touchLink} href={path("/for-agents/reference")}>{t("Full publishing guide")} →</a></p>
  </div>;
}
