import { Copy } from "lucide-react";
import { installCommands } from "@reslope/contracts/install-commands";
import { code } from "../account/classes";
import { cn } from "../cn";
import { Button, touchLink } from "../design";
import { PageSection, pageColumn } from "../page-section";
import { useUi } from "../runtime";
import { agentPrompt } from "./agent-prompt";
import CommandBlock, { useCopy } from "./command-block";

const link = cn(touchLink, "underline underline-offset-3");

function CopyBox({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const { t } = useUi();
  const { copy, copied } = useCopy(text);
  return <div className={cn("command grid gap-3.5 rounded-xl border border-border bg-card p-4", primary ? "justify-items-start" : "items-center sm:grid-cols-[minmax(0,1fr)_auto]")}>
    <code className={cn(code, "sm:text-[13px]/5")}>{text}</code>
    <Button variant={primary ? "primary" : "secondary"} className="justify-self-start" onClick={() => void copy()}><Copy aria-hidden="true" />{copied ? t("Copied") : label}</Button>
    <span role="status" className="sr-only">{copied && t("Copied")}</span>
    {copied === false && <p role="alert" className="m-0 text-destructive">{t("Could not copy. Select the text and copy it yourself.")}</p>}
  </div>;
}

/** The whole guide for people. Agents read `/for-agents.md`. */
export default function SetupGuide({ base }: { base: string }) {
  const { path, t, siteName } = useUi();
  return <div className={pageColumn}>
    <PageSection id="agent" title={t("Give your agent this prompt")} about={t("It works with every assistant that can open a link. You approve it once.")}>
      <CopyBox primary text={agentPrompt(base, t, siteName)} label={t("Copy prompt")} />
    </PageSection>
    <PageSection id="mcp" title={t("Or add the server address")} about={t("For apps that ask for an MCP server.")}>
      <CopyBox text={base.replace(/\/$/, "") + "/mcp"} label={t("Copy address")} />
    </PageSection>
    {/* The full guide has the command line too, which `#cli` in older links means. */}
    <p id="cli" className="m-0"><a className={link} href={path("/for-agents/reference")}>{t("Read the full guide")}</a></p>
  </div>;
}

/** Commands that install or replace this server's skill and rules. They stand at the end of the full guide. */
export function Downloads({ base }: { base: string }) {
  const { t } = useUi();
  const commands = installCommands(base);
  const download = (name: keyof typeof commands, file: string, label: string) => <div className="mb-4 grid gap-2">
    <a className={cn(link, "justify-self-start")} href={`${base}/for-agents/${file}`}>{label}</a>
    <CommandBlock copyLabel={t("Copy command")} command={commands[name]} />
  </div>;
  return <section id="install-skill" className="mt-10">
    <h2 className="mb-3 text-lg/6.5 font-semibold">{t("Install the skill or rules")}</h2>
    {download("claude", "skill.zip", t("Claude Code skill"))}
    {download("codex", "skill.zip", t("Codex skill (~/.agents/skills)"))}
    {download("agents", "AGENTS.md", t("AGENTS.md block (add to a repository)"))}
    {download("cursor", "cursor-rule.mdc", t("Cursor rule"))}
  </section>;
}
