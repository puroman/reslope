import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, Link2, UserRound, ClipboardCopy, type LucideIcon } from "lucide-react";
import { mcpTools, dataMcpTools } from "@reslope/contracts/mcp-tools";
import { useUi } from "../runtime";
import { code, segment, segments } from "../account/classes";
import { cn } from "../cn";
import { Button } from "../design/button";
import { focusRing } from "../design/control-classes";
import { Label } from "../design/field";
import { Input } from "../design/input";
import { Pressable } from "../design/pressable";
import { disclosure } from "../sharing/classes";
import { guideCommands } from "./commands";
import { agentPrompt } from "./agent-prompt";
import CommandBlock, { useCopy } from "./command-block";
import TokenCreate from "./token-create";

type Connection = { base: string; signedIn: boolean; oidcEnabled: boolean; dcrEnabled?: boolean };
const bodyText = "text-(--color-text-secondary) [&_p]:m-0";
const heading = "m-0 text-[17px]/6 font-semibold text-foreground sm:text-base/6";
const stack = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3";

const catalog = [...mcpTools, ...dataMcpTools];
const tabs = [
  { id: "agent", title: "Hand to an agent", Page: Prompt },
  { id: "cli", title: "Command-line CLI", Page: Cli },
  { id: "mcp", title: "MCP connection", Page: Mcp },
];

export default function AgentConnectionGuide(props: Connection) {
  const { t } = useUi();
  const [active, activate] = useState(0);
  useEffect(() => {
    function followLocation() {
      const index = tabs.findIndex(({ id }) => id === (location.hash.slice(1) || "agent"));
      if (index >= 0) activate(index);
    }
    followLocation();
    window.addEventListener("popstate", followLocation);
    return () => window.removeEventListener("popstate", followLocation);
  }, []);
  function visit(index: number) {
    if (active === index) return;
    history.pushState(null, "", "#" + tabs[index].id);
    activate(index);
  }
  function move(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1;
    const to = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key];
    if (typeof to !== "number") return;
    event.preventDefault();
    visit(to);
    document.getElementById("tab-" + tabs[to].id)?.focus();
  }
  return <div className="mb-8">
    <div role="tablist" className={cn(segments, "mx-auto mb-6 grid w-fit grid-cols-3 gap-0.5 max-sm:w-full")} aria-label={t("Connection method")}>
      {tabs.map(({ id, title }, i) => <Pressable key={id} role="tab" className={cn(segment, "flex-wrap gap-x-1.5 gap-y-0 px-3 text-center sm:min-h-7 sm:text-sm/5")} id={`tab-${id}`} aria-controls={id} aria-selected={i === active}
        tabIndex={i === active ? 0 : -1} onClick={() => visit(i)} onKeyDown={event => move(event, i)}>
        {t(title)}{id === "agent" && <small className="text-xs/4 font-normal text-(--color-text-secondary)">{t("Recommended")}</small>}
      </Pressable>)}
    </div>
    {tabs.map(({ id, Page }, i) => <section role="tabpanel" className={cn(focusRing, "scroll-mt-16 rounded-lg [&[hidden]]:hidden")} key={id} id={id} tabIndex={0} hidden={i !== active} aria-labelledby={`tab-${id}`}><Page {...props} /></section>)}
  </div>;
}

function Prompt({ base }: { base: string }) {
  const { siteName, t } = useUi();
  function instruction(Icon: LucideIcon, title: string, detail: string) {
    return <li className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-3 border-border px-4 py-3 not-first:border-t sm:grid-cols-[20px_160px_minmax(0,1fr)] sm:items-center"><Icon className="mt-0.5 text-muted-foreground sm:mt-0" aria-hidden="true" size={16} /><strong className="font-medium">{title}</strong><p className="m-0 text-(--color-text-secondary) max-sm:col-start-2">{detail}</p></li>;
  }
  return <>
    <CommandBlock command={agentPrompt(base, t, siteName)} size="large" /><p className="mt-3 mb-8 text-muted-foreground">{t("Works with Claude Code, Cursor, Codex and other assistants that can read a URL.")}</p>
    <ol className="m-0 mb-8 list-none rounded-xl border border-border bg-card p-0 shadow-(--shadow-xs)">
      {instruction(ClipboardCopy, t("Copy the line"), t("Send it to the agent you are working in."))}
      {instruction(UserRound, t("Approve once"), t("If it asks to sign in, approve the terminal session you started yourself."))}
      {instruction(Link2, t("View and share"), t("Open the published work and choose who can access it."))}
    </ol>
    <div className={cn("connection-capabilities", bodyText)}><h2 className={cn(heading, "mb-1")}>{t("Keep working after publishing")}</h2><p>{t("Ask the agent to update a site, search previous work or read its text. It follows the server's publishing and access policies.")}</p></div>
  </>;
}

const step = (n: number, title: string, body: ReactNode) =>
  <section className="mt-4 grid gap-3 rounded-xl border border-border bg-card p-4 shadow-(--shadow-xs) sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6 sm:p-5">
    <h2 className={cn(heading, "flex items-start gap-2.5")}><span className="grid size-6 flex-none place-items-center rounded-full bg-primary text-xs font-medium text-primary-foreground" aria-hidden="true">{n}</span>{title}</h2>
    <div className={cn(stack, bodyText)}>{body}</div>
  </section>;

function Details({ className, open, title, children }: { className?: string; open?: boolean; title: string; children: ReactNode }) {
  return <details className={cn("rounded-lg [&>:not(summary)]:mt-2!", className)} open={open}>
    <summary className={cn(disclosure, "font-medium text-foreground")}>{title}<ChevronDown size={14} aria-hidden="true" /></summary>
    {children}
  </details>;
}

function useAuthentication(enabled: boolean, label: string, signIn: string) {
  const { t } = useUi();
  const [manual, setManual] = useState(!enabled);
  return { manual, choices: enabled && <div role="group" aria-label={label} className={cn("connection-auth", segments, "inline-grid grid-cols-2 gap-0.5 justify-self-start")}>
    <Pressable className={segment} onClick={() => setManual(false)} aria-pressed={!manual}>{signIn}</Pressable>
    <Pressable className={segment} onClick={() => setManual(true)} aria-pressed={manual}>{t("Use a token")}</Pressable>
  </div> };
}

function Cli({ oidcEnabled, base }: Connection) {
  const { t } = useUi();
  const { manual, choices } = useAuthentication(oidcEnabled, t("Authentication method"), t("Browser sign-in"));
  const { install, token, login, publish, verify, more } = guideCommands(base);
  const command = (command: string) => <CommandBlock copyLabel={t("Copy command")} command={command} />;
  return <>
    <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-(--color-text-secondary)">{t("Current server")} <code className={cn(code, "sm:leading-5")}>{base}</code></p>
    {step(1, t("Install the CLI"), <>
      <p>{t("The CLI provides all operations from your terminal. MCP connects remotely without installing it.")}</p><Details className="connection-install" title={t("View installation steps")}>
        <p>{t("Requires Bun 1.5+ on the machine running your CLI or agent.")}</p>{command(install)}<p>{t("If reslope is not found, add the directory printed by bun pm bin -g to PATH, then restart your terminal or agent client.")}</p>
      </Details>
    </>)}
    {step(2, t("Authenticate"), <>
      {choices || <p>{t("Browser sign-in is not configured on this server. Search, read and site details work without a token where access permits. Publishing, updating, sharing and deleting require a token in the current CLI/MCP client. The default local setup issues no credentials: use browser uploads or the agent publishing guide, or ask the operator to configure OIDC or RESLOPE_PUBLISH_API_TOKEN for authenticated use.")}</p>}
      {command(manual ? token : login)}
      {manual ? <><p>{t("Works in Bash and zsh. Paste the token at the hidden prompt; it is not written into the command history. Environment credentials override saved credentials. Never paste a token into chat or commit it to a repository.")}</p><p>{t("Operator tokens have broad privileges and cannot list personal sites. Verify an operator token by publishing a test file; whoami has no personal identity to display.")}</p></> : <p>{t("Open the verification page, sign in and approve the session you started. The CLI saves this personal credential on this machine.")}</p>}
    </>)}
    {step(3, t("Publish and verify"), <>{command(manual ? publish : [verify, publish].join("\n"))}<p>{t("Replace dist/ with your build output. Publishing creates a private artifact. Use visibility unlisted only when you want to share the main link.")}</p></>)}
    <Details className={cn("mt-5", bodyText)} title={t("Update, search and read commands")}>{command(more)}<p>{t("Replace YOUR_SITE_SLUG with the identifier in the site's address. Update writes a new version; search and read respect your access permissions.")}</p></Details>
  </>;
}

function Mcp({ base, signedIn, oidcEnabled, dcrEnabled = true }: Connection) {
  const { path, t } = useUi();
  const { choices, manual } = useAuthentication(oidcEnabled, t("Authorization method"), t("Sign in from the client"));
  const [secret, change] = useState("");
  const { copied, copy } = useCopy(secret);
  const { endpoint, cursor, cursorOauth } = guideCommands(base, secret || undefined);
  const empty = !secret.trim();
  const copyLabel = t("Copy token"), account = <a href={path("/account?tab=tokens")}>{t("Account")}</a>;
  const tokenId = "mcp-access-token";
  const authorization = manual ? <div className={stack}>
    <p>{t("Use a personal token to act with your account permissions. Create one below or paste an existing token. Tokens stay in this page's memory and are never saved by this page.")}</p>
    {signedIn ? <TokenCreate onCreated={change} /> : <p>{t("Sign in to create a personal token. Without browser sign-in, ask the operator for a configured token; it has administrator privileges.")}</p>}
    <Label htmlFor={tokenId} className="-mb-1.5">{t("Access token")}</Label>
    <div className="connection-token-value flex items-center gap-2">
      <Input type="text" className="flex-1 font-mono" id={tokenId} value={secret} onChange={e => change(e.target.value)} spellCheck={false} autoCapitalize="none" autoComplete="off" />
      <Button className="flex-none" onClick={copy} aria-label={copyLabel} disabled={empty}>{copied ? t("Copied") : copyLabel}</Button>
    </div>
    <span role="status" className="sr-only">{copied && t("Copied")}</span>
    {copied === false && <p role="alert" className="text-destructive">{t("Could not copy automatically. Select the token and copy it manually.")}</p>}
    <p>{t("Copy the configuration before leaving. Manage and revoke personal tokens on your Account page.")} {account}</p>
  </div> : <div className={stack}>
    <p>{t("Clients with OAuth support — ChatGPT, Claude and others — need no token. Add the server address, choose OAuth, and the client opens this site's sign-in and a consent page; disconnect it at any time from your Account page.")}</p>
    <Details open title={t("ChatGPT")}><p>{t("Settings → Connectors → Create. Enter the server address and set Authentication to OAuth.")}</p>
      <p>{dcrEnabled ? t("Under Client registration choose Dynamic Client Registration: ChatGPT connects to this server, so it works from any network. Client ID Metadata Document also works, but only if this server can reach chatgpt.com — if the consent page says the client metadata document could not be fetched, switch to Dynamic Client Registration.") : t("Under Client registration choose Client ID Metadata Document (dynamic registration is turned off on this server). This requires that this server can reach chatgpt.com.")}</p>
      <p>{t("Leave the default scopes empty: this server asks for artifacts:read and artifacts:write itself. Create, then approve the connection in the window ChatGPT opens.")}</p>
    </Details>
    <Details title={t("Claude, Cursor and other clients")}><p>{t("Add a custom connector or remote MCP server with the address alone, without a token or header. When the client asks you to sign in, approve the connection in the browser window it opens.")}</p></Details>
  </div>;
  return <>
    <p className="m-0 text-(--color-text-secondary)">{t("Connect directly to this server over HTTP. No Bun, CLI installation or local MCP process is needed.")}</p>
    {step(1, t("MCP server address"), <CommandBlock copyLabel={t("Copy command")} command={endpoint} />)}
    {step(2, t("Authorize your agent"), <>{choices}{authorization}</>)}
    {step(3, t("Copy MCP configuration"), <div className={stack}>
      <CommandBlock disabled={manual && empty} copyLabel={t("Copy configuration")} command={manual ? cursor : cursorOauth} />
      <p>{manual ? t("The configuration contains your token. Keep it in your client's private user settings, outside repositories. If your client asks for separate fields, use the server address and Authorization: Bearer token.") : t("For clients configured with a JSON file. This entry holds no credential; the client starts the sign-in itself. ChatGPT needs no configuration file.")}</p>
      {manual && <Details title={t("Client-specific instructions")}><p>{t("For Cursor, merge this entry into mcpServers in ~/.cursor/mcp.json. Other clients may use different configuration keys; choose Streamable HTTP and supply the same Authorization header.")}</p><p>{t("A client that only starts local MCP commands can run reslope mcp from the CLI instead: it forwards to this server with the same token.")}</p></Details>}
    </div>)}
    {step(4, t("Verify the connection"), <><p>{t("Reload the client and check that {count} tools are available. Ask “What artifacts have I published?” without naming MCP. Then publish a test file, read it back and delete it. Use reslope_connection to diagnose identity or limits.", { count: String(catalog.length) })}</p><p>{t("In ChatGPT, ask “What artifacts have I published?” in a new conversation; the first answer should already list your sites. Connected applications can be reviewed and disconnected on your Account page.")}</p></>)}
    <div className={cn("connection-capabilities mt-8", bodyText)}>
      <h2 className={cn(heading, "mb-1")}>{t("Available tools")}</h2><p>{t("Publish and update · Search and read · List and share")}</p>
      <Details className="mt-2" title={t("All tools and parameters")}><p>{t("Your MCP client discovers each tool's parameter schema automatically. Export, rollback and delete are also available; confirm destructive actions before use.")}</p>
        <dl className="connection-tools mb-0">{catalog.map(([id, title]) => <div className="grid gap-x-3 border-b border-border py-2 sm:grid-cols-2" key={id}><dt className="text-foreground"><code className={code}>{id}</code></dt><dd className="m-0">{t(title)}</dd></div>)}</dl>
        <p>{t("The reslope://skill resource provides the publishing contract and runtime limits. Full HTTP API details remain in the publishing guide below.")}</p>
      </Details>
    </div>
  </>;
}
