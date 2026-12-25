/** `reslope workspace defaults`: the access that new artifacts of a workspace start with, and whether viewers may edit its artifacts. */
import { Option, type Command } from "commander";
import { reads } from "./arguments.js";
import { changeOptions, existingStay, policyOptions, policyView, type Flags } from "./access-several.js";
import type { AdminTools } from "./admin-shared.js";
import { audienceHelp, opensFurther, serverWord } from "./audience.js";
import type { Session } from "./cli.js";
import type { ReslopeClient, ViewerAccess, Workspace, WorkspacePolicy, WorkspaceViewers } from "./client.js";
import { policyText, samePolicy } from "./folder-sharing.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";

interface State extends WorkspacePolicy { viewers: WorkspaceViewers }
/** What `workspace` shares with this group. */
interface Shared {
  manage(work: (c: ReslopeClient, rows: Workspace[]) => Promise<void>): Promise<void>;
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

/** `VIEWER_EDIT_PERMISSIONS` and `viewerEditSql` on the server. A download (`openExport`) asks only whether somebody may read. */
const viewersReach = () => t("This counts for accounts that the main link lets in by itself (team, login, unlisted, public), not for guests, people who came in with a passcode, or artifacts without an owner. Whoever can open an artifact can download it, with either setting.");
/** What the server does: `viewerEditSql` in src/lib/sharing-sql.ts asks at every request, `startMainLink` in src/lib/sharing/main.ts only once for each artifact. */
const viewersEffects = (now: State, { choice, effective }: WorkspaceViewers) => [
  t("This also changes artifacts that exist already, at once and whoever owns them, except those with a setting of their own."),
  t(effective === "edit" ? "Viewers may then change the content and read its source."
    : "Viewers may then no longer change the content or read its source, unless a role allows it."),
  viewersReach(),
  ...choice === "inherit" ? [t("From then on this follows the server: when its default changes, it changes here too, at once.")]
    : now.viewers.choice === "inherit" ? [t("Until now this followed the server. To follow it again, use --viewers inherit.")] : [],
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

  reads(defaults.command("show")).description(t("Show the access that new artifacts in a workspace start with, and whether viewers may edit its artifacts")).argument("<workspace>", id)
    .addHelpText("after", t("Your own defaults, which go first for what you publish, are in: reslope defaults show"))
    .action((word: string) => manage(async (c, rows) => {
      const row = await open(c, rows, word), now = await read(c, row);
      emit(seen(row, now), () => say([t("Workspace: {workspace}", { workspace: name(row) }), ...lines(now), ...closed(row)]));
    }));

  changeOptions(policyOptions(defaults.command("set").description(t("Choose the access that new artifacts in a workspace start with, and whether viewers may edit its artifacts")).argument("<workspace>", id))
    .addOption(new Option("--viewers <right>", t("whether viewers may edit, and read the source, or inherit to follow the server; also changes existing artifacts")).choices(["view", "edit", "inherit"])))
    .addHelpText("after", "\n" + t("Audiences:") + "\n" + audienceHelp() + "\n\n" + t("With --viewers edit, viewers may change the content and read its source.") + " " + viewersReach() + "\n\n" + t("It asks if new artifacts would be open to more people, if the workspace followed the default of the server until now, and whenever --viewers lets viewers edit; without a terminal and with --json that needs --yes (otherwise exit code 2). --audience and --comments leave existing artifacts as they are. --viewers changes them at once, except those with a setting of their own. Exit code 4: the defaults changed meanwhile, and nothing was saved. Exit code 5: the first of two changes was saved, and the second was not, or its answer was lost."))
    .action((word: string, { audience, comments, viewers, dryRun, yes }: Flags & { viewers?: ViewerAccess }) => {
      if (!audience && !comments && !viewers) usage("Give at least one of --audience, --comments and --viewers");
      return manage(async (c, rows) => {
        const row = await open(c, rows, word), now = await read(c, row), before = seen(row, now), command = next("workspace defaults show", row.id);
        const wanted = { audience: audience ? serverWord(audience) : now.policy.audience, comments: comments ? comments === "on" : now.policy.comments };
        const policy = (audience || comments) && (now.inherited || !samePolicy(now.policy, wanted)) ? wanted : undefined, editing: WorkspaceViewers | undefined = viewers && viewers !== now.viewers.choice ? { ...now.viewers, choice: viewers, effective: viewers === "inherit" ? now.viewers.inherited : viewers } : undefined;
        if (!policy && !editing) return emit({ ...before, changed: false, dryRun }, () => say([t("Nothing changed in {workspace}.", { workspace: name(row) }), ...lines(now)]));

        const change = policy && { text: t("new artifacts start with {policy}", { policy: policyText(policy) }), wanted: policyView(policy), unclear: { audience: null, comments: null, inherited: null, openToMore: null }, apply: (state: State): State => ({ ...state, policy, inherited: false }),
          send: () => c.setWorkspacePolicy(row.id, policy).then(answered => answered.policy && samePolicy(answered.policy, policy) ? answered : undefined) };
        const right = editing && { text: viewersText(editing) + (editing.choice === "inherit" ? " " + t("({origin})", { origin: origin(true) }) : ""), wanted: { viewers: editing.choice }, unclear: { viewers: null, viewersInherited: null }, apply: (state: State): State => ({ ...state, viewers: editing }),
          send: () => c.setWorkspaceViewers(row.id, editing.choice).then(answered => answered.choice === editing.choice && answered.effective === editing.effective ? answered : undefined) };
        // What closes goes first. Otherwise new artifacts could open to more people while viewers may still edit.
        const steps = (editing?.effective === "view" ? [right, change] : [change, right]).filter(step => !!step), after = steps.reduce((state, { apply }) => apply(state), now);
        const openToMore = opensFurther(now.policy.audience, after.policy.audience), effects = [...editing ? viewersEffects(now, editing) : [], ...policy ? policyEffects(now) : [], ...closed(row)];
        const title = t("Defaults of {workspace}: {before} -> {after}", { workspace: name(row), before: stateText(now), after: stateText(after) }) + (openToMore ? "; " + t("new artifacts open to more people") : "");
        if (openToMore || editing?.effective === "edit" || policy && now.inherited) await confirmation(yes ?? dryRun)([title + "?", ...effects]);
        if (!dryRun) {
          // The server takes no condition with these changes, so this is as close as it gets.
          const latest = await read(c, row);
          if (JSON.stringify([seen(row, latest), latest.viewers.inherited]) !== JSON.stringify([before, now.viewers.inherited])) throw new CliError("Nothing was changed. The defaults changed meanwhile, so look again.", EXIT.changed, { next: command });
          const { doubt } = look(command), rest = steps.slice(1).map(({ text }) => " " + t("Not sent: {change}.", { change: text })).join("");
          let saved = now;
          for (const { text, wanted, unclear, apply, send } of steps) {
            try { await save<object>(send, { next: command, doubt: () => doubt() + (saved === now ? rest : "") }); }
            catch (error) {
              // Only without a clear answer, save has made its own error.
              const maybeSaved = error instanceof CliError;
              if (saved === now) throw maybeSaved ? error : new CliError(t("Nothing was changed. {reason}", { reason: describe(error).message }), undefined, { cause: error });
              emit({ ...seen(row, saved), changed: true, before, openToMore: opensFurther(now.policy.audience, saved.policy.audience), ...maybeSaved && unclear, failed: { ...wanted, maybeSaved } }, () => {});
              throw new CliError([t("Saved: {change}.", { change: steps[0].text }), t(maybeSaved ? "Not confirmed: {change}." : "Not saved: {change}.", { change: text }), describe(error).message].join("\n"), EXIT.partly, { cause: error, next: command });
            }
            saved = apply(saved);
          }
        }
        emit({ ...seen(row, after), changed: true, before, openToMore, effects, dryRun }, () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], title, ...lines(after), ...effects]));
      });
    });
}
