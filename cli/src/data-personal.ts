/** `reslope data runtime` and `reslope data personal`: what an app lets this person do, and their own private records there. */
import { type Command, Argument } from "commander";
import { adminTools, count } from "./admin-shared.js";
import { reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { PersonalChange, PersonalRecord, RuntimeQuestion } from "./data-contract.js";
import { jsonText, t } from "./i18n.js";
import { answer, CliError, EXIT, NO_DATA_WRITE, usage } from "./outcome.js";

const questions = ["permissions", "roles", "metadata", "me", "can", "profiles", "search", "connector_status"] as const;

function question(action: typeof questions[number], values: string[]): RuntimeQuestion {
  const [first, second] = values;
  if (action === "can") {
    if (values.length !== 2 || first !== "read" && first !== "write") usage("Give read or write and one path, for example: can write reviews/today");
    return { action, operation: first, path: second };
  }
  if (action === "profiles") return values.length ? { action, ids: values } : usage("Give at least one ID from the data");
  if (action === "search") return values.length === 1 ? { action, query: first } : usage("Give one name to search for");
  return values.length ? usage(t("{action} takes nothing after it", { action })) : { action };
}

type Flags = { versionId?: string; export?: true; share?: string; withdraw?: string; delete?: string; deleteAll?: true; yes?: true; dryRun?: true };

const record = ({ path, preview, shared }: PersonalRecord) => [path,
  ...shared ? [t("  shared as {path}: {data}", { path: shared.path, data: jsonText(shared.data) })]
    : preview ? [t("  private. Sharing would publish {path}: {data}", { path: preview.path, data: jsonText(preview.data) })] : [t("  private. It has nothing to share in this version.")]];

export function personalData(session: Session) {
  const { program, client, emit, next, confirmation } = session, { say, save } = adminTools(session);
  const data = program.commands.find(command => command.name() === "data")!;
  const versioned = (command: Command) => command.option("--version-id <id>", t("use this served content version; current rules still apply"));

  versioned(reads(data.command("runtime")).description(t("Ask what an artifact's page lets you do there")).argument("<slug>"))
    .addArgument(new Argument("<question>", t("what to ask")).choices(questions)).argument("[value...]", t("for can: read or write, and a path; for profiles: IDs; for search: a name"))
    .addHelpText("after", t("It answers as the page itself would be answered, for your account. It changes nothing. To run a connector, use connectors run."))
    .action(async (slug: string, action: typeof questions[number], values: string[], { versionId }: Flags) => {
      const body = question(action, values), result = await client(false).dataRuntime(slug, body, versionId);
      emit({ slug, action, result }, () => say([jsonText(result)!]));
    });

  versioned(data.command("personal").description(t("Review, export, share, withdraw or delete your own private records in an app")).argument("<slug>"))
    .option("--export", t("print the complete records as JSON"))
    .option("--share <path>", t("publish the summary of this record to the people who can open the app"))
    .option("--withdraw <path>", t("take the summary of this record back"))
    .option("--delete <path>", t("delete this record and its summary"))
    .option("--delete-all", t("delete all your records here and their summaries"))
    .option("--dry-run", t("show what would happen, and send nothing")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("Without an option it lists your records and what sharing would publish. A change is for exactly what it shows: if the record or the app changed meanwhile, nothing happens (exit code 4). Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json."))
    .action(async (slug: string, flags: Flags) => {
      const { versionId, yes, dryRun } = flags, chosen = (["export", "share", "withdraw", "delete", "deleteAll"] as const).filter(name => flags[name] !== undefined), [action] = chosen;
      if (chosen.length > 1) usage("Give only one of --export, --share, --withdraw, --delete and --delete-all");
      if ((yes || dryRun) && (!action || action === "export")) usage("--yes and --dry-run belong to --share, --withdraw, --delete or --delete-all");
      if (action === "export") {
        const result = await client().dataPersonal(slug, { action }, versionId);
        return emit(result, () => say([jsonText(result)!]));
      }
      const confirm = action && confirmation(yes ?? dryRun), c = client(), state = await c.dataPersonal(slug, { action: "review" }, versionId);
      if (!action) return emit(state, () => say(state.records.length ? state.records.flatMap(record) : [t("You have no private records in this app.")]));

      if (!state.writable) throw new CliError(NO_DATA_WRITE, EXIT.failed, { code: "forbidden", denied: true });
      const path = flags[action], rows = action === "deleteAll" ? state.records : state.records.filter(row => row.path === path), [row] = rows;
      if (!row) throw new CliError(action === "deleteAll" ? "You have no private records in this app." : t("You have no private record at {path}.", { path: String(path) }), EXIT.failed, { code: "not_found" });
      if (action === "share" && row.shared) throw new CliError("This record is shared already.", EXIT.failed, { code: "already_shared" });
      if (action === "share" && !row.preview) throw new CliError("This record has nothing to share in this version of the app.", EXIT.failed, { code: "not_shareable" });
      if (action === "withdraw" && !row.shared) throw new CliError("This record is not shared.", EXIT.failed, { code: "not_shared" });
      const effects = [action === "share" ? t("People who can open the app can see this summary. The rest of the record stays private.")
        : action === "withdraw" ? t("The summary disappears from the app. Your private record stays.")
          : t("The records and their summaries go from the app. Copies that somebody made stay.")];
      const title = action === "share" ? t("Share this summary?") : action === "withdraw" ? t("Withdraw this summary?") : count(rows.length, "Delete {n} private record?", "Delete {n} private records?");
      const lines = [...rows.flatMap(record), ...effects], look = next("data personal", slug);
      if (!dryRun) {
        await confirm!([title, ...lines]);
        const body: PersonalChange = action === "deleteAll" ? { action: "delete_all", review: state.review } : { action, path: row.path, review: row.review };
        await save(() => c.dataPersonal(slug, body, versionId), { need: ["ok"], next: look, doubt: () => t("The server did not confirm the change, so it may have happened. Look before you repeat it: {command}", { command: look }) }).catch(error => {
          if (answer(error)?.status !== 409) throw error;
          throw new CliError("Nothing was changed. The record or what the app shares changed meanwhile. Look again before you decide.", EXIT.changed, { cause: error, code: "conflict", next: look });
        });
      }
      emit({ slug, action: action === "deleteAll" ? "delete_all" : action, records: rows, changed: true, effects, dryRun }, () => say([dryRun ? t("Nothing was sent. This would happen:") : t("Done:"), ...lines]));
    });
}
