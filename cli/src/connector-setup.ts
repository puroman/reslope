/** `reslope connectors set-key`, `approve` and `connect`: what an owner agrees to before a Live connector may run. */
import { adminTools } from "./admin-shared.js";
import type { Session } from "./cli.js";
import { ApiError, type ConnectorKey, type ReslopeClient } from "./client.js";
import { connectorLines, connectorView } from "./data-write.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT, usage } from "./outcome.js";
import { covers } from "./powers.js";
import { distinct } from "./sign-ins.js";

interface Flags { dryRun?: true; yes?: true }
interface Found { connector: ConnectorKey; declarationHash: string }

/** The provider whose consent page this connector needs. The others take a key. */
function providerOf({ declaration = {} }: ConnectorKey) {
  const { type, requests = {} } = declaration as { type?: string; requests?: Record<string, object> };
  if (type === "google_docs") return "google" as const;
  return type === "linear" && Object.values(requests).some(request => "project" in request) ? "linear" as const : undefined;
}

export function connectorSetup(session: Session) {
  const { program, emit, next, source, confirmation } = session, { say, asAdmin, save } = adminTools(session);
  const group = program.commands.find(command => command.name() === "connectors")!;
  const allow = t("Only the owner of the artifact can do it. Needs the power connectors: reslope login --allow connectors.");
  const asks = t("It always shows first what the connector declares. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json.");
  const command = (name: string, description: string) => group.command(name).description(description).argument("<slug>").argument("<name>", t("connector name from connectors status"));
  const asking = (name: string, description: string) => command(name, description)
    .option("--dry-run", t("show what would be approved, and change nothing")).option("--yes", t("do it without asking"));

  /** The connector as its owner sees it now, before anything is asked. */
  async function find(c: ReslopeClient, slug: string, name: string): Promise<Found> {
    // A token that has ended would only find no artifact here.
    const { user, token } = await c.me();
    if (!covers(token?.scopes ?? [], "connectors")) throw new ApiError(user ? 403 : 401, "Sign in with a personal account", user && { code: "insufficient_scope", scope: "connectors" });
    const { connectors, declarationHash } = await c.connectors(slug), connector = connectors.find(row => row.name === name);
    if (!connector) throw new CliError(t("{slug} has no connector named {name}. It has: {names}", { slug, name, names: connectors.map(row => oneLine(row.name)).join(", ") || "-" }), EXIT.failed, { code: "not_found" });
    return { connector, declarationHash };
  }
  const checked = (slug: string, name: string) => { distinct([slug], t("An artifact identifier")); distinct([name], t("A connector name")); };
  const effects = (host: string) => [t("The server then sends these requests to {host} with your access, and saves the answers in the shared data of the artifact.", { host }),
    t("Whoever may read that data sees them. Check who can open the artifact first.")];

  async function agree(slug: string, name: string, { dryRun, yes }: Flags, title: (host: string) => string, send: (c: ReslopeClient, found: Found) => Promise<{ ok?: true }>, check?: (found: Found) => void) {
    checked(slug, name);
    const confirm = confirmation(yes ?? dryRun);
    await asAdmin(async c => {
      const found = await find(c, slug, name);
      check?.(found);
      const connector = connectorView(found.connector), heading = title(connector.host), does = effects(connector.host), status = next("connectors status", slug);
      if (!dryRun) {
        await confirm([heading + "?", ...connectorLines(connector), ...does]);
        await save(() => send(c, found), { need: ["ok"], next: status });
      }
      // The state is the one from before, so the answer names the command that shows the new one.
      emit({ slug, connector, effects: does, changed: true, dryRun, next: status }, () => say([...dryRun ? [t("Nothing was sent. This would happen:")] : [], heading, ...connectorLines(connector), ...does]));
    }, "connectors");
  }
  const consent = ({ connector: { host, declaration }, declarationHash }: Found) => ({ declarationHash, ...declaration?.type === "http" && { confirmedHost: host } });

  asking("set-key", t("Store or replace the key of a Live connector. The first key also approves what it declares"))
    .requiredOption("--key-file <file>", t("read the key from this file, or from the input with -"))
    .addHelpText("after", [t("The key is never an argument, and nothing shows it again. Use one that can only read."), allow, asks].join(" "))
    .action(async (slug: string, name: string, { keyFile, ...flags }: Flags & { keyFile: string }) => {
      if (keyFile === "-" && !flags.yes && !flags.dryRun) usage("With --key-file - the input holds the key, so nobody can answer there: add --yes, or look first with --dry-run");
      // Before anything is asked. A file that cannot be read must not look like a lost answer.
      const key = flags.dryRun ? "" : (await source(keyFile)).replace(/\r?\n$/, "");
      await agree(slug, name, flags, host => t("Store the key of {name} for {host} on {slug}", { name, host, slug }),
        (c, found) => c.setConnectorKey(slug, name, { ...consent(found), key }),
        ({ connector }) => { if (providerOf(connector)) throw new CliError(t("{name} takes no key. Connect it with: {command}", { name, command: next("connectors connect", slug, name) }), EXIT.failed, { code: "not_supported" }); });
    });
  asking("approve", t("Approve what a Live connector declares now, such as after a change"))
    .addHelpText("after", [allow, asks].join(" "))
    .action((slug: string, name: string, flags: Flags) => agree(slug, name, flags, host => t("Approve {name} for {host} on {slug}", { name, host, slug }), (c, found) => c.approveConnector(slug, name, consent(found))));
  command("connect", t("Start the read-only connection of a Live connector to Google Docs or Linear"))
    .addHelpText("after", [t("It prints a link that works for ten minutes. The owner opens it, signs in to this server and consents at the provider. That also approves what the connector declares."), allow].join(" "))
    .action(async (slug: string, name: string) => {
      checked(slug, name);
      await asAdmin(async c => {
        const { connector: row, declarationHash } = await find(c, slug, name), provider = providerOf(row), connector = connectorView(row);
        if (!provider) throw new CliError(t("{name} uses a key. Store it with: {command}", { name, command: next("connectors set-key --key-file FILE", slug, name) }), EXIT.failed, { code: "not_supported" });
        const { authorizationUrl } = await save(() => c.connectProvider(slug, name, provider, declarationHash), { need: ["authorizationUrl"] }), status = next("connectors status", slug);
        emit({ slug, connector, provider, authorizationUrl, effects: effects(connector.host), next: status }, () => say([...connectorLines(connector), ...effects(connector.host),
          t("Open this link within ten minutes, and sign in as the owner: {url}", { url: authorizationUrl! }), t("Then look with: {command}", { command: status })]));
      }, "connectors");
    });
}
