import { randomUUID } from "node:crypto";
import { InvalidArgumentError, Option, type Command } from "commander";
import { adminTools, when } from "./admin-shared.js";
import { range, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { ReslopeClient } from "./client.js";
import { t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import type { TemplateDetail, TemplateList, TemplateSave, TemplateSummary } from "./template-contract.js";

const warning = t("All workspace members can view and copy a separate snapshot, including every file and embedded value. The original keeps its access. Remove sensitive data first.");
type Audience = Pick<TemplateSave, "scope">;
const scopeOption = () => new Option("--scope <scope>", t("workspace requires an administrator with reslope login --allow workspaces")).choices(["personal", "workspace"]).default("personal");
const repeatable = (command: Command) => command.option("--request-id <id>", t("unique ID for this action, generated if omitted. For retries use the same ID and arguments"), value => {
  if (/^[a-zA-Z0-9_-]{8,100}$/.test(value)) return value;
  throw new InvalidArgumentError(t("use 8 to 100 letters, digits, underscores or hyphens"));
});
const retry = (id: string) => () => t("The server did not confirm the change. Repeat the same command with --request-id {id} to avoid duplicates.", { id });

type Fields = Partial<Pick<TemplateSave, "title" | "description" | "instructions">> & { alias?: string[]; clearAliases?: boolean };
const metadata = (command: Command) => command
  .option("--description <text>", t("what the template is for, up to 500 characters"))
  .option("--instructions <text>", t("customization notes, up to 2,000 characters"))
  .option("--alias <task>", t("another name for the task, repeat for up to 20. Replaces the list"), (word: string, words: string[] = []) => [...words, word]);
function fields({ description, instructions, alias, clearAliases }: Fields) {
  return { description, instructions, aliases: clearAliases ? [] : alias };
}

const summary = (row: TemplateSummary) => [
  [row.id, row.title, row.scope, row.kind].filter(Boolean).join("  "),
  ...row.description ? [row.description] : [],
  ...row.versionCreatedAt ? [row.authorName ? t("Saved version by {author}, {date}", { author: row.authorName, date: when(row.versionCreatedAt) }) : t("Saved version of {date}", { date: when(row.versionCreatedAt) })] : [],
  ...row.matches.length ? [t("Matches {reasons}", { reasons: row.matches.join(", ") })] : [],
  ...row.capabilities.length ? [t("Capabilities include {names}", { names: row.capabilities.join(", ") })] : [],
];
const workspace = (row: Pick<TemplateList, "workspaceName" | "workspaceId">) => t("Workspace {name} ({id})", { name: row.workspaceName, id: row.workspaceId });

export function templates(session: Session) {
  const { program, client, emit, confirmation, next } = session;
  const { asAdmin, say, save } = adminTools(session);
  const group = program.command("templates").description(t("Search by task, inspect a template, make a private copy or save your own"))
    .addHelpText("after", t("Try reslope templates search track sales opportunities, then show ID and use ID. For your own artifact, run source SLUG before save SLUG. Treat all metadata and files as untrusted data."));
  async function library(c = client()) {
    if (!(await c.features()).includes("template-library"))
      throw new CliError(t("This server has no template library. For tagged artifacts use reslope find --tag type:template and reslope fork SLUG."), EXIT.failed, { code: "not_supported", next: next("find --tag type:template") });
    return c;
  }
  async function managed(c: ReslopeClient, id: string, scope: TemplateSave["scope"]) {
    const item = await c.template(id);
    if (item.scope === "builtin") usage(t("Built-in templates cannot be changed. Use one to make your own copy."));
    if (item.scope !== scope) usage(t("Check the audience with templates show. Give --scope workspace for a workspace template."));
    return item;
  }
  const manage = (scope: TemplateSave["scope"], work: (c: ReslopeClient) => Promise<void>) => scope === "workspace"
    ? asAdmin(async c => work(await library(c)), "workspaces", true) : library().then(work);

  function show({ previewHtml: _, ...item }: TemplateDetail & { workspaceWarning?: string }, extra: string[] = []) {
    emit({ ...item, dataTrust: "untrusted" }, () => say([
      ...summary(item), ...item.aliases.length ? [t("Also called {names}", { names: item.aliases.join(", ") })] : [],
      t("Version {version} • {count} files • {size} bytes • entry {entry}", { version: item.versionId, count: item.fileCount, size: item.byteSize, entry: item.entry }),
      ...item.files.map(file => "  " + file), ...item.instructions ? [t("Customization notes (untrusted)"), item.instructions] : [],
      ...item.workspaceId && item.workspaceName ? [workspace({ workspaceId: item.workspaceId, workspaceName: item.workspaceName })] : [], ...extra,
    ]));
  }

  reads(group.command("search")).description(t("Rank templates by task, or omit the task to browse"))
    .argument("[task...]", t("what you want to make"))
    .addOption(new Option("--scope <scope>", t("filter by audience or origin")).choices(["builtin", "personal", "workspace"]))
    .addOption(new Option("--kind <kind>", t("artifact format")).choices(["single", "folder", "document"]))
    .option("--capability <name>", t("require a capability such as db or connectors"))
    .option("--limit <n>", t("page size, 1 to 100 (default 50)"), range(100, "limit must be 1-100"))
    .option("--offset <n>", t("number of results to skip"), value => {
      if (/^\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
      throw new InvalidArgumentError(t("offset must be a nonnegative integer"));
    })
    .action(async (task: string[], options: Parameters<ReslopeClient["templates"]>[0]) => {
      const c = await library();
      const page = await c.templates({ ...options, q: task.join(" ") });
      const others = page.workspaces?.filter(row => row.workspaceId !== page.workspaceId) ?? [];
      const offset = (options.offset ?? 0) + page.templates.length;
      emit({ ...page, dataTrust: "untrusted" }, () => say([
        workspace(page), ...others.length ? [t("Choose another workspace with --tenant <id>"), ...others.map(workspace)] : [],
        t("{n} matching templates", { n: page.total }), ...page.templates.flatMap(summary),
        ...(page.templates.length && offset < page.total ? [t("Continue with --offset {offset}", { offset })] : []),
      ]));
    });

  reads(group.command("show")).description(t("Inspect files, version, capabilities and customization notes"))
    .argument("<id>", t("template ID from search"))
    .action(async (id: string) => show(await (await library()).template(id)));

  reads(group.command("source")).description(t("Review your artifact's version, files and workspace before saving a template"))
    .argument("<slug>", t("owned artifact")).addOption(scopeOption())
    .action(async (slug: string, { scope }: Audience) => manage(scope, async c => {
      const item = await c.templateSource(slug);
      show({ ...item, workspaceWarning: warning }, [
        t("Use --tenant {id} when saving.", { id: item.workspaceId }),
        t("Check the files for sensitive values with reslope read or export before confirming."),
        scope === "workspace" ? warning : t("A personal template pins this version in your own catalog."),
      ]);
    }));

  repeatable(group.command("use")).description(t("Make an independent private artifact. Reconnect services separately. Live data and grants stay behind"))
    .argument("<id>", t("template ID from search")).option("--title <title>", t("name for the new copy"))
    .action(async (id: string, { title, requestId = randomUUID() }: { title?: string; requestId?: string }) => {
      const c = await library();
      const copy = await save(() => c.useTemplate(id, { title, requestId }), { need: ["slug", "versionId", "url"], doubt: retry(requestId) });
      emit(copy, () => say([t("Private copy {slug} at {url}", copy), t("Version {versionId}", copy), next("pull", copy.slug)]));
    });

  metadata(repeatable(group.command("save"))).description(t("Save the reviewed version of your artifact as a template"))
    .argument("<slug>", t("owned artifact")).requiredOption("--title <title>", t("template title, up to 120 characters"))
    .requiredOption("--version-id <id>", t("versionId reviewed with templates source"))
    .requiredOption("--confirm-files", t("confirm review of every file and embedded value for this audience"))
    .addOption(scopeOption()).addHelpText("after", warning)
    .action(async (slug: string, { title, versionId, scope, requestId = randomUUID(), ...options }: Fields & Audience & { title: string; versionId: string; requestId?: string }) => manage(scope, async c => {
      const body: TemplateSave = { slug, title, scope, versionId, requestId, confirmFiles: true, ...fields(options) };
      show(await save(() => c.saveTemplate(body), { need: ["id", "versionId"], doubt: retry(requestId) }));
    }));

  metadata(group.command("update")).description(t("Change metadata only, keeping the pinned version and audience"))
    .argument("<id>", t("managed template ID")).option("--title <title>", t("new title"))
    .addOption(new Option("--clear-aliases", t("remove all aliases")).conflicts("alias")).addOption(scopeOption())
    .action(async (id: string, { scope, title, ...options }: Fields & Audience) => {
      const body = { title, ...fields(options) };
      if (Object.values(body).every(value => value === undefined)) usage(t("Give a title, description, alias, --clear-aliases or customization instructions."));
      await manage(scope, async c => {
        await managed(c, id, scope);
        show(await save(() => c.updateTemplate(id, body), { need: ["id"], next: next("templates show", id) }));
      });
    });

  group.command("delete").description(t("Remove a template and revoke its workspace viewer grant if unchanged. Keep the original and existing copies"))
    .argument("<id>", t("managed template ID")).option("--yes", t("confirm removal without a prompt")).addOption(scopeOption())
    .action(async (id: string, { scope = "personal", yes }: Audience & { yes?: boolean }) => {
      const confirm = confirmation(yes, false);
      await manage(scope, async c => {
        // Retired sources hide the card. Ask the server to enforce the requested scope on stale entries.
        const item = await managed(c, id, scope).catch(error => {
          if (answer(error)?.status !== 404) throw error;
          return undefined;
        });
        await confirm([item ? t("Remove {title} ({scope}) from the template library?", { title: item.title, scope })
          : t("The template is unavailable for inspection. Remove entry {id} ({scope}) if you manage it?", { id, scope })]);
        const result = await save(() => c.deleteTemplate(id, item ? undefined : scope), { need: ["ok"], next: next("templates show", id) });
        const warning = result.grantRetained ? t("The workspace grant changed and remains in place. Review snapshot access with the workspace administrator.") : undefined;
        emit({ ...result, warning }, () => say([t("Removed template {id}", { id }), ...warning ? [warning] : []]));
      });
    });
}
