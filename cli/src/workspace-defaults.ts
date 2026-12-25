/** `reslope workspace defaults`: the access that new artifacts of a workspace start with, and whether viewers may edit its artifacts. */
import { Option, type Command } from "commander";
import { changeOptions, existingStay, policyOptions, policyView, type Flags } from "./access-several.js";
import type { AdminTools } from "./admin-shared.js";
import { audienceHelp, opensFurther, serverWord } from "./audience.js";
import type { Session } from "./cli.js";
import type { ReslopeClient, Workspace, WorkspacePolicy, WorkspaceViewers } from "./client.js";
import { policyText, samePolicy } from "./folder-sharing.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";

interface State extends WorkspacePolicy { viewers: WorkspaceViewers }
/** What `workspace` shares with this group. */
interface Shared {
  manage(work: (c: ReslopeClient, rows: Workspace[]) => Promise<void>, power: "workspaces"): Promise<void>;
  find(c: ReslopeClient, rows: Workspace[], name: string): Promise<Workspace>;
  view(row: Workspace): object;
  name(row: Workspace): string;
}

const viewersText = ({ effective }: WorkspaceViewers) => t(effective === "edit" ? "viewers may edit" : "viewers may not edit");
const stateText = ({ policy, viewers }: State) => policyText(policy) + ", " + viewersText(viewers);
const origin = (inherited: boolean) => t(inherited ? "the default of the server" : "set for this workspace");
const lines = ({ policy, inherited, viewers }: State) => [
  t("New artifacts start with: {policy} ({origin})", { policy: policyText(policy), origin: origin(inherited) }),
  t("All artifacts without a setting of their own: {viewers} ({origin})", { viewers: viewersText(viewers), origin: origin(viewers.choice === "inherit") }),
];

/** What the server does: `viewerEditSql` in src/lib/sharing-sql.ts asks at every request, `startMainLink` in src/lib/sharing/main.ts only once for each artifact. */
const viewersEffects = (now: State, editing: "edit" | "view") => [
  t("This also changes artifacts that exist already, at once and whoever owns them, except those with a setting of their own."),
  t(editing === "edit" ? "Signed-in people, except guests, who can open an artifact through its main link may then change its content too. Title, sharing and deletion stay with its owner and editors."
    : "Signed-in people who can open an artifact only through its main link may not change its content any more. Whoever has a role that allows editing keeps it."),
  ...now.viewers.choice === "inherit" ? [t("Until now this followed the server. To follow it again, use the settings of the workspace in the browser.")] : [],
];
const policyEffects = (now: State) => [
  t("Who can open it, and comments, count for new artifacts: of everybody in the workspace who has no sharing defaults of their own, unless they choose the access when they publish, or share the folder or library it goes into. A copy never opens further than its original, and artifacts of guest accounts stay private."),
  existingStay(),
  ...now.inherited ? [t("Until now new artifacts followed the default of the server. The server offers no way back to that.")] : [],
];

export function workspaceDefaults(session: Session, workspace: Command, { say, save }: AdminTools, { manage, find, view, name }: Shared) {
  const { emit, next, confirmation } = session, { look } = tools(session);
  const defaults = workspace.command("defaults").description(t("The access that new artifacts in a workspace start with, and whether viewers may edit its artifacts"));
  const id = t("ID or slug of the workspace, in full");
  const seen = (row: Workspace, { policy, inherited, viewers }: State) => ({ workspace: view(row), ...policyView(policy), inherited, viewers: viewers.effective, viewersInherited: viewers.choice === "inherit" });

  async function open(c: ReslopeClient, rows: Workspace[], word: string) {
    const row = await find(c, rows, word);
    // To anybody else, the server says that they lack the role, because nobody has one in a disabled workspace.
    if (row.disabledAt !== null && row.role !== "platform-admin") throw new CliError(t("The workspace {workspace} is disabled. Only an administrator of the server can see or change its defaults, and enable it.", { workspace: name(row) }), EXIT.failed, { code: "workspace_disabled" });
    return row;
  }
  async function read(c: ReslopeClient, { id }: Workspace): Promise<State> {
    try {
      const [{ policy, inherited }, viewers] = await Promise.all([c.workspacePolicy(id), c.workspaceViewers(id)]);
      return { policy, inherited, viewers };
    } catch (error) {
      if (answer(error)?.status !== 401 || !await c.me().then(({ operator, user }) => operator && !user, () => false)) throw error;
      throw new CliError(t("The operator token cannot see or change the defaults of a workspace: the server wants a person for that. Unset RESLOPE_TOKEN and use the sign-in of an administrator of the workspace or of the server, after {command}", { command: next("login --allow workspaces") }),
        EXIT.failed, { cause: error, code: "personal_sign_in_required", denied: false, next: null });
    }
  }
  const closed = ({ disabledAt }: Workspace) => disabledAt === null ? [] : [t("The workspace is disabled. Until it is enabled, nobody can open its artifacts or publish into it.")];

  defaults.command("show").description(t("Show the access that new artifacts in a workspace start with, and whether viewers may edit its artifacts")).argument("<workspace>", id)
    .addHelpText("after", t("Your own defaults, which go first for what you publish, are in: reslope defaults show"))
    .action((word: string) => manage(async (c, rows) => {
      const row = await open(c, rows, word), now = await read(c, row);
      emit(seen(row, now), () => say([t("Workspace: {workspace}", { workspace: name(row) }), ...lines(now), ...closed(row)]));
    }, "workspaces"));

  changeOptions(policyOptions(defaults.command("set").description(t("Choose the access that new artifacts in a workspace start with, and whether viewers may edit its artifacts")).argument("<workspace>", id))
    .addOption(new Option("--viewers <right>", t("whether signed-in people who can open an artifact through its main link may edit it; also changes existing artifacts")).choices(["view", "edit"])))
    .addHelpText("after", "\n" + t("Audiences:") + "\n" + audienceHelp() + "\n\n" + t("It asks if new artifacts would be open to more people, and always for --viewers edit; without a terminal and with --json that needs --yes (otherwise exit code 2). --audience and --comments leave existing artifacts as they are. --viewers changes them at once, except those with a setting of their own. Exit code 4: the defaults changed meanwhile, and nothing was saved. Exit code 5: only the first of two changes was saved."))
    .action((word: string, { audience, comments, viewers, dryRun, yes }: Flags & { viewers?: "view" | "edit" }) => {
      if (!audience && !comments && !viewers) usage("Give at least one of --audience, --comments and --viewers");
      return manage(async (c, rows) => {
        const row = await open(c, rows, word), now = await read(c, row), before = seen(row, now), command = next("workspace defaults show", row.id);
        const wanted = { audience: audience ? serverWord(audience) : now.policy.audience, comments: comments ? comments === "on" : now.policy.comments };
        const policy = (audience || comments) && (now.inherited || !samePolicy(now.policy, wanted)) ? wanted : undefined, editing = viewers !== now.viewers.choice ? viewers : undefined;
        if (!policy && !editing) return emit({ ...before, changed: false, dryRun }, () => say([t("Nothing changed in {workspace}.", { workspace: name(row) }), ...lines(now)]));

        const saved: State = policy ? { ...now, policy, inherited: false } : now, after: State = editing ? { ...saved, viewers: { choice: editing, effective: editing } } : saved;
        const openToMore = opensFurther(now.policy.audience, after.policy.audience), effects = [...editing ? viewersEffects(now, editing) : [], ...policy ? policyEffects(now) : [], ...closed(row)];
        const title = t("Defaults of {workspace}: {before} -> {after}", { workspace: name(row), before: stateText(now), after: stateText(after) }) + (openToMore ? "; " + t("new artifacts open to more people") : "");
        if (openToMore || editing === "edit") await confirmation(yes ?? dryRun)([title + "?", ...effects]);
        if (!dryRun) {
          // The server takes no condition with these changes, so this is as close as it gets.
          if (JSON.stringify(seen(row, await read(c, row))) !== JSON.stringify(before)) throw new CliError("Nothing was changed. The defaults changed meanwhile, so look again.", EXIT.changed, { next: command });
          const { doubt } = look(command);
          if (policy) await save(() => c.setWorkspacePolicy(row.id, policy).then(answered => answered.policy && samePolicy(answered.policy, policy) ? answered : undefined),
            { next: command, doubt: () => doubt() + (editing ? " " + t("Whether viewers may edit was not sent.") : "") });
          if (editing) try {
            await save(() => c.setWorkspaceViewers(row.id, editing).then(answered => answered.choice === editing ? answered : undefined), { next: command, doubt });
          } catch (error) {
            if (!policy) throw error;
            // Only without a clear answer, save has made its own error.
            const maybeSaved = error instanceof CliError;
            emit({ ...seen(row, saved), ...maybeSaved && { viewers: null, viewersInherited: null }, changed: true, before, openToMore, failed: { viewers: editing, maybeSaved } }, () => {});
            throw new CliError([t("Saved: new artifacts start with {policy}.", { policy: policyText(policy) }), t(maybeSaved ? "Not confirmed: {viewers}." : "Not saved: {viewers}.", { viewers: viewersText(after.viewers) }), describe(error).message].join("\n"), EXIT.partly, { cause: error, next: command });
          }
        }
        emit({ ...seen(row, after), changed: true, before, openToMore, effects, dryRun }, () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], title, ...lines(after), ...effects]));
      }, "workspaces");
    });
}
