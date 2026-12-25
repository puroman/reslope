/** `reslope admin apply`: brings the server to what a file says, one step after the other. It removes nobody and deletes nothing. */
import type { Command } from "commander";
import { planSettings, sendSettings } from "./admin-config.js";
import { line, openFile, shown, unusable, wrong, type Compared } from "./admin-file.js";
import { groupEffects, sendGroup } from "./admin-server.js";
import { count, type AdminTools, type Save } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { AdminAccount, ReslopeClient, Workspace } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT } from "./outcome.js";
import type { MatchedWorkspace } from "./server-file.js";
import { administers, demoted, disabled, enabled, founded, joins, memberName, outsider, permanent, roleName, SHARED, workspaceSteps } from "./workspace.js";

/** How far a step has come. What fails after "saved" was confirmed by the server. */
type Stage = "unsent" | "refused" | "unclear" | "saved";
/** Reads for a step. Its error says that nothing was sent; that of the client would speak of an upload, or advise to run the command again. */
type Reading = <T>(work: () => Promise<T>) => Promise<T>;
type Steps = ReturnType<typeof workspaceSteps>;
interface Step {
  step: "settings" | "tagGroup" | "workspace.create" | "workspace.enable" | "workspace.rename" | "member.add" | "member.role" | "workspace.disable";
  /** Where the file asks for it. */
  places: string[];
  /** A new workspace gets its ID when it is created. */
  workspace?: { id: string | null; slug: string; name: string };
  member?: { id: string; email: string | null };
  title(): string;
  effects: string[];
  /** What only the server can say. */
  unchecked?: string;
  /** False if somebody else was faster. */
  run(): Promise<boolean>;
}
const view = ({ step, places, workspace, member, title, effects }: Step) => ({ step, places, workspace: workspace && { ...workspace }, member, title: title(), effects });
const person = (account: AdminAccount) => memberName(outsider(account, ""));

/** The members whose role is not as in the file, with the role they have now. */
const roleChanges = ({ found, members = [] }: MatchedWorkspace) => members.map(row => ({ ...row, was: found?.members.find(({ id }) => id === row.id)?.role ?? null })).filter(row => row.role !== row.was);

/** Who creates a new workspace: by ID, so it is the one administrator whom the server cannot add by address, if there is just one. */
function founderOf({ found, members = [] }: MatchedWorkspace, accounts: AdminAccount[], { unaddable }: Steps) {
  if (found) return;
  const admins = members.filter(({ role }) => role === "admin"), byId = admins.filter(({ id }) => unaddable(accounts.find(row => row.id === id)!, accounts));
  return byId.length === 1 ? byId[0] : admins[0];
}

/** What the server would refuse or store in another way, as far as it can be seen before. Together with the problems found so far. */
async function check(c: ReslopeClient, { matched, accounts, differences, problems: before }: Compared, spaces: Steps) {
  const { accountClosed, unaddable } = spaces, problems = [...before], people = new Map(accounts.map(row => [row.id, row]));
  const note = (place: string, message: string) => { problems.push(oneLine(place + ": " + message)); };
  /** What follows from something that is wrong already is not said again. */
  const noted = (place: string) => before.some(line => line.startsWith(place));
  function length(place: string, text: unknown, max: number) {
    if (typeof text === "string" && (text !== text.trim() || text.length > max)) note(place, t("must have 1 to {max} characters, without white space around them", { max }));
  }
  for (const { kind, place, file } of differences) {
    if (kind === "tagGroup") length(place + ".label", file, 40);
    if (kind === "workspace.name") length(place, file, 100);
  }
  for (const space of matched.workspaces ?? []) {
    const { place, id, slug, name, found, members = [] } = space, changes = roleChanges(space), founder = founderOf(space, accounts, spaces);
    if (noted(place + ": ")) continue;
    if (!found) {
      if (id !== undefined) note(place + ".id", t("this server has no workspace with the ID {id}, and nobody can choose an ID. To create a workspace, leave the id out", { id }));
      else if (slug !== undefined && !noted(place + ".slug")) try {
        if (!(await c.workspaceSlug(slug)).available) note(place + ".slug", t("the slug {slug} is taken", { slug }));
      } catch (error) {
        if (answer(error)?.status !== 400) throw error;
        note(place + ".slug", answer(error)!.message);
      }
      if (name === undefined && !noted(place + ".name")) note(place + ".name", t("is missing. A new workspace needs a name"));
      length(place + ".name", name, 100);
      if (!founder && !noted(place + ".members")) note(place + ".members", t("a new workspace needs at least one member with the role admin"));
    }
    if (space.disabled && id === SHARED) note(place + ".disabled", t("The workspace {id} is built in and cannot be disabled.", { id: SHARED }));
    for (const row of changes) {
      const account = people.get(row.id)!;
      if (account.disabledAt !== null) note(row.place, accountClosed(outsider(account, "")));
      if (found?.disabled && space.disabled !== false) note(row.place, t("the workspace is disabled, so its members cannot be changed. To enable it, write disabled: false"));
      const problem = row.was === null && row.id !== founder?.id && unaddable(account, accounts, found?.id);
      if (problem) note(row.place, problem.text);
    }
    const roles = new Map([...found?.members ?? [], ...members].map(row => [row.id, row.role]));
    if (changes.some(({ was }) => was === "admin") && !noted(place + ".members") && ![...roles].some(([id, role]) => role === "admin" && people.get(id)?.disabledAt === null))
      note(place + ".members", t("nobody would be left who administers the workspace with an active account. Give another member the role admin"));
  }
  return problems;
}

/** Everything that differs, as steps in the order in which they are possible: whoever gets a role gets it before another one loses it. */
function stepsOf(c: ReslopeClient, { matched, state, accounts, differences }: Compared, tenants: Workspace[], save: Save, reading: Reading, spaces: Steps) {
  const { membersOf, addressOf, sendMember, sendEdit } = spaces;
  const steps: Step[] = [], guests = t("The server refuses a role for a guest account."), people = new Map(accounts.map(row => [row.id, row])), changed = differences.filter(({ kind }) => kind === "setting");
  if (changed.length) {
    const { after, effects, unchecked } = planSettings(state.rows, new Map(changed.map(({ setting, file }) => [setting!, file === null ? null : String(file)])));
    steps.push({ step: "settings", places: changed.map(({ place }) => place), title: () => t("Change settings for everybody: {keys}", { keys: after.map(({ key }) => key).join(", ") }), effects, unchecked,
      run: async () => (await sendSettings(c, save, after)).changed.length > 0 });
  }
  for (const { kind, place, tagGroup, file, server } of differences) if (kind === "tagGroup") {
    const name = tagGroup!, label = file as string, old = server as string | null;
    steps.push({ step: "tagGroup", places: [place], effects: groupEffects({ name, label: old }, label), title: () => old === null ? t("Add the tag group {name} ({label})", { name, label }) : t("Change the label of the tag group {name} to {label}", { name, label }),
      async run() { await sendGroup(c, save, { name, label }); return true; } });
  }
  for (const space of matched.workspaces ?? []) {
    const { place, found, name = found?.name } = space, workspace = { id: found?.id ?? null, slug: space.slug!, name: found?.name ?? name! };
    const shownName = () => `${workspace.name} (${workspace.id ?? workspace.slug})`;
    const edit = (step: Step["step"], key: string, title: () => string, effects: string[], change: { name: string } | { disabled: boolean }, done: (row: Workspace) => boolean) =>
      steps.push({ step, places: [place + key], workspace, title, effects, async run() { await sendEdit(c, workspace.id!, change, done); if ("name" in change) workspace.name = change.name; return true; } });
    const founder = people.get(founderOf(space, accounts, spaces)?.id ?? "");
    if (founder) steps.push({ step: "workspace.create", places: [place], workspace, member: { id: founder.id, email: founder.email }, title: () => t("Create the workspace {workspace}", { workspace: shownName() }), effects: founded(person(founder)), unchecked: guests,
      async run() { ({ id: workspace.id } = await save(() => c.createWorkspace(workspace.slug, workspace.name, founder.id), { need: ["id"] })); return true; } });
    if (found?.disabled && space.disabled === false) edit("workspace.enable", ".disabled", () => t("Enable the workspace {workspace}", { workspace: shownName() }), enabled(), { disabled: false }, row => row.disabledAt === null);
    if (found && name !== found.name) edit("workspace.rename", ".name", () => t("Rename the workspace {workspace} to {name}", { workspace: `${found.name} (${found.id})`, name: name! }), [permanent()], { name: name! }, row => row.name === name);

    const roles = roleChanges(space).filter(({ id }) => id !== founder?.id), after = new Map(found?.members.map(row => [row.id, row.role]));
    /** Whether an active administrator with a verified address is left. More about who can sign in cannot be said here. */
    const verified = () => [...after].some(([id, role]) => { const row = people.get(id); return role === "admin" && row?.disabledAt === null && row.emailVerified && !!row.email; });
    for (const { id, role, was, place } of [...roles.filter(({ was }) => was !== "admin"), ...roles.filter(({ was }) => was === "admin")]) {
      after.set(id, role);
      const alone = was === "admin" && !verified() ? [t("Then no active administrator of this workspace has a verified address. While sign-in is restricted, an account without one may be unable to sign in.")] : [];
      const account = people.get(id)!, words = () => ({ person: person(account), workspace: shownName(), role: roleName(role) });
      steps.push({ step: was === null ? "member.add" : "member.role", places: [place + ".role"], workspace, member: { id, email: account.email },
        title: () => was === null ? t("Add {person} to {workspace} as {role}", words()) : t("Change the role of {person} in {workspace} to {role}", words()),
        effects: was === null ? joins(role) : role === "admin" ? [administers()] : [...demoted(), ...alone], unchecked: guests,
        async run() {
          const target = { id: workspace.id!, name: workspace.name }, known = await reading(() => membersOf(c, target)), before = known.find(({ userId }) => userId === id) ?? outsider(account, target.id);
          if (before.role === role) return false;
          if (before.role !== was) throw new CliError(t("Nothing was sent for this step: in {workspace}, {person} is {role} now.", { ...words(), role: roleName(before.role) }), EXIT.changed);
          const adding = was === null ? { email: await addressOf(c, account, target.id), known } : undefined;
          try { return (await sendMember(c, target, { before, role, adding })).changed; }
          catch (error) {
            // From membershipRefusal in src/lib/access/membership.ts, which says tenant.
            if (!answer(error)?.message.startsWith("Guest accounts cannot be added to a tenant")) throw error;
            throw new CliError(t("{person} is a guest account. A guest cannot be added to a workspace or get a role in it.", words()), EXIT.failed, { code: "guest_account" });
          }
        } });
    }
    if (space.disabled && !found?.disabled) edit("workspace.disable", ".disabled", () => t("Disable the workspace {workspace}", { workspace: shownName() }), disabled(tenants.find(({ id }) => id === found?.id) ?? {}), { disabled: true }, row => row.disabledAt !== null);
  }
  return steps;
}

export function administerApply(admin: Command, session: Session, { say, asAdmin, save }: AdminTools, search: (c: ReslopeClient, q: string) => Promise<AdminAccount[]>) {
  const { emit, io, next, confirmation } = session;
  /** The steps with what they do. What is the same for several in a row is said once. */
  const lines = (steps: { title: string; effects: string[] }[]) => steps.flatMap(({ title, effects }, i) => ["  " + title, ...String(effects) === String(steps[i + 1]?.effects) ? [] : effects.map(line => "    " + line)]);

  admin.command("apply").description(t("Change the server to what a file of \"admin export\" says. Removes nobody and deletes nothing"))
    .argument("<file>", t("YAML or JSON file, or - to read standard input"))
    .option("--dry-run", t("show every step and what it does, and send no change")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. What the file does not mention stays as it is. The whole file is checked first; then the steps are sent one by one, and it stops at the first that fails. Exit codes: 0 done or nothing to do, 2 the file is wrong, 4 the server changed since the export or meanwhile, 5 something was saved, but not everything. A file with an old revision is refused only if it would change something. The answer lists what is done, what failed and what is not done. Nothing is undone."))
    .action(async (name: string, { dryRun, yes }: { dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun), read = await openFile(session, c => search(c, ""), name);
      const look = oneLine(t("See what differs before you decide: {command}", { command: next("admin diff", name === "-" ? "FILE" : name) }));
      let stage: Stage;
      const careful: Save = async (send, options) => {
        try {
          const saved = await save(send, { ...options, doubt: () => t("The server did not confirm this step. It may have been saved, and the request may still finish.") + " " + look });
          stage = "saved";
          return saved;
        }
        catch (error) {
          // Without a clear answer, save has made its own error.
          stage = error instanceof CliError ? "unclear" : "refused";
          throw error;
        }
      };
      const reading: Reading = async work => {
        try { return await work(); }
        catch (error) {
          const { status, explained } = answer(error) ?? {}, moved = error instanceof CliError;
          const reason = moved ? t("the accounts kept changing") : status !== undefined && !explained ? "HTTP " + status : describe(error).message;
          throw new CliError(t("This step was not sent, because the server could not be read: {reason}. Earlier steps, if any, are listed under done.", { reason }) + " " + look, moved ? EXIT.changed : undefined, { cause: error });
        }
      };
      const spaces = workspaceSteps(session, careful, (c, q) => reading(() => search(c, q)));
      await asAdmin(async c => {
        async function plan() {
          const found = await read(c), { tenants } = await c.workspaces(), problems = await check(c, found, spaces);
          const steps = problems.length ? [] : stepsOf(c, found, tenants, careful, reading, spaces);
          return { found, problems, steps, facts: JSON.stringify([found.state, steps.map(view)]) };
        }
        const { found, problems, steps, facts } = await plan(), { server, revision, serverChanged } = found;
        if (problems.length) throw wrong(problems);
        /** With problems the comparison knows only a part of the file, so it is left out. */
        const state = (now?: Compared) => {
          const { differences, onlyOnServer } = now && !now.problems.length ? now : { differences: null, onlyOnServer: null };
          return { server, revision: now?.revision ?? null, problems: now?.problems ?? null, differences, onlyOnServer, invalidSettings: now?.state.invalidSettings ?? null };
        };
        const stays = ({ problems, onlyOnServer, state: { invalidSettings } }: Compared) => {
          if (problems.length) return say([t("The file does not fit the server any more, so the two could not be compared:"), ...problems.map(line => "  " + line)]);
          if (onlyOnServer.length) say([count(onlyOnServer.length, "Not in the file, so it stays: {n}", "Not in the file, so they stay: {n}")]);
          for (const row of onlyOnServer) io.out(line(row, shown(row.kind, row.server)));
          say(invalidSettings.map(unusable));
        };
        if (!steps.length) return emit({ changed: false, done: [], failed: null, notDone: [], ...state(found) }, () => { say([t("No differences. Nothing was sent.")]); stays(found); });
        if (serverChanged) throw new CliError(t("Nothing was sent. The server is not as it was when this file was exported.") + " " + look + "\n" + t("Then export again and make your change there, or take the line \"revision\" out of the file to apply it to the server as it is now."), EXIT.changed);

        const views = steps.map(view);
        if (dryRun) {
          const notChecked = [...new Set(steps.flatMap(({ unchecked }) => unchecked ?? []))].join(" ") || undefined;
          return emit({ changed: true, dryRun, done: [], failed: null, notDone: views, notChecked, ...state(found) }, () => {
            say([t("Nothing was sent. This would happen, in this order:"), ...lines(views), ...notChecked ? [t("Not checked: {line}", { line: notChecked })] : []]);
            stays(found);
          });
        }
        await confirm([t("Change the server {server} as the file says?", { server }), ...lines(views), t("What the file does not mention stays as it is. Nobody is removed.")]);
        if (!yes && (await plan()).facts !== facts) throw new CliError(t("Nothing was changed. The server is not as you saw it any more.") + " " + look, EXIT.changed);

        const done: (ReturnType<typeof view> & { changed: boolean })[] = [];
        let failure: { error: unknown } | undefined;
        for (const step of steps) {
          stage = "unsent" as Stage;
          try {
            const changed = await step.run();
            done.push({ ...view(step), changed });
          } catch (error) { failure = { error }; break; }
        }
        const now = await read(c).catch(() => undefined), saved = !!failure && stage === "saved", changed = saved || done.some(row => row.changed);
        const problem = failure && describe(failure.error), failed = problem ? { ...view(steps[done.length]), code: problem.code, message: problem.message, saved, maybeSaved: saved || stage === "unclear" } : null;
        const notDone = steps.slice(done.length + 1).map(view), part = (head: string, rows: ReturnType<typeof view>[]) => rows.length ? [t(head), ...lines(rows)] : [];
        emit({ changed: changed || (failed?.maybeSaved ? null : false), done, failed, notDone, ...state(now) }, () => {
          say([...part("Done:", done), ...part(saved ? "Saved, but it is not as asked now, or could not be checked:" : failed?.maybeSaved ? "Failed, but it may have been saved:" : "Failed:", failed ? [failed] : []), ...part("Not done:", notDone),
            ...now ? [t("Revision of the server now: {revision}", { revision: now.revision })] : []]);
          if (now) stays(now);
        });
        if (failure && !changed) throw failure.error;
        if (problem) throw new CliError([t("The file was applied only in part."), problem.message, ...problem.message.includes(look) ? [] : [look]].join("\n"), EXIT.partly, { cause: failure!.error });
        if (!now) io.err(t("The server confirmed every step, but reading it again failed.") + " " + look);
        else if (now.problems.length) throw new CliError(t("The server confirmed every step, but the file does not fit it any more, so the two could not be compared: somebody else may have changed it.") + " " + look, EXIT.changed);
        else if (now.differences.length) throw new CliError(t("The server confirmed every step, but it differs from the file again: somebody else may have changed it.") + " " + look, EXIT.changed);
      });
    });
}
