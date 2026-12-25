/** `reslope admin apply`: brings the server to what a file says, one step after the other. Only with --prune it removes members and tag groups; it never deletes a workspace, an account or an artifact. */
import type { Command } from "commander";
import { planSettings, sendSettings } from "./admin-config.js";
import { line, openFile, shown, unusable, wrong, type Compared } from "./admin-file.js";
import { dropGroup, groupEffects, readGroup, sendGroup, ungrouped } from "./admin-server.js";
import { count, type AdminTools, type Save } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { AdminAccount, ReslopeClient, Workspace } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT } from "./outcome.js";
import type { MatchedWorkspace } from "./server-file.js";
import { administers, demoted, disabled, enabled, founded, joins, memberName, outsider, permanent, removed, roleName, SHARED, workspaceSteps, type Member } from "./workspace.js";

/** How far a step has come. What fails after "saved" was confirmed by the server. */
type Stage = "unsent" | "refused" | "unclear" | "saved";
/** Reads for a step. Its error says that nothing was sent; that of the client would speak of an upload, or advise to run the command again. */
type Reading = <T>(work: () => Promise<T>) => Promise<T>;
type Steps = ReturnType<typeof workspaceSteps>;
interface Step {
  step: "settings" | "tagGroup" | "workspace.create" | "workspace.enable" | "workspace.rename" | "member.add" | "member.role" | "member.remove" | "tagGroup.remove" | "workspace.disable";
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

/** Somebody else changed what a step is about. */
const halted = (message: string) => new CliError(oneLine(message), EXIT.changed);

/** The members whose role is not as in the file, with the role they have now. */
const roleChanges = ({ found, members = [] }: MatchedWorkspace) => members.map(row => ({ ...row, was: found?.members.find(({ id }) => id === row.id)?.role ?? null })).filter(row => row.role !== row.was);

/** What is missing from a list that the file has. --prune removes this and nothing else. */
const missing = ({ matched, onlyOnServer }: Compared) => onlyOnServer.filter(({ kind, workspace }) =>
  kind === "tagGroup" ? !!matched.tagGroups : kind === "member" && !!matched.workspaces?.find(({ found }) => found && found.id === workspace!.id)?.members);
/** The members who have to go, as the server sees them. Their blockers are not in what the file is compared with. */
async function leavers(c: ReslopeClient, found: Compared, { membersOf }: Steps) {
  const wanted = missing(found).filter(({ kind }) => kind === "member"), rows: Member[] = [];
  for (const id of new Set(wanted.map(({ workspace }) => workspace!.id!))) {
    const members = await membersOf(c, { id });
    for (const { member, server } of wanted.filter(({ workspace }) => workspace!.id === id)) {
      const row = members.find(({ userId }) => userId === member!.id);
      if (row?.role !== server) throw new CliError(t("Nothing was sent. The members of the workspace {id} changed while they were read. Try again.", { id }), EXIT.changed);
      rows.push(row!);
    }
  }
  return rows;
}
/** How many people the steps take out of a workspace. */
const removals = (steps: Pick<Step, "step" | "member">[]) => new Set(steps.filter(({ step }) => step === "member.remove").map(({ member }) => member!.id)).size;

/** Who creates a new workspace: by ID, so it is the one administrator whom the server cannot add by address, if there is just one. */
function founderOf({ found, members = [] }: MatchedWorkspace, accounts: AdminAccount[], { unaddable }: Steps, exact: boolean) {
  if (found) return;
  const admins = members.filter(({ role }) => role === "admin"), byId = admins.filter(({ id }) => unaddable(accounts.find(row => row.id === id)!, accounts, exact));
  return byId.length === 1 ? byId[0] : admins[0];
}

/** What the server would refuse or store in another way, as far as it can be seen before. Together with the problems found so far. */
async function check(c: ReslopeClient, { matched, accounts, differences, problems: before, serverChanged }: Compared, spaces: Steps, exact: boolean, leaving?: Member[]) {
  const { accountClosed, unaddable } = spaces, problems = [...before], people = new Map(accounts.map(row => [row.id, row]));
  const note = (place: string, message: string) => { problems.push(oneLine(place + ": " + message)); };
  /** What follows from something that is wrong already is not said again. */
  const noted = (place: string) => before.some(line => line.startsWith(place));
  function length(place: string, text: unknown, max: number) {
    if (typeof text === "string" && (text !== text.trim() || text.length > max)) note(place, t("must have 1 to {max} characters, without white space around them", { max }));
  }
  if (leaving && serverChanged === null && !noted("revision: ")) note("revision", t("is missing. --prune removes whom the file does not name, so it has to know that nobody was added after the export. Export again and make your change there"));
  for (const { kind, place, file } of differences) {
    if (kind === "tagGroup") length(place + ".label", file, 40);
    if (kind === "workspace.name") length(place, file, 100);
  }
  for (const space of matched.workspaces ?? []) {
    const { place, id, slug, name, found, members = [] } = space, changes = roleChanges(space), founder = founderOf(space, accounts, spaces, exact);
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
      const problem = row.was === null && row.id !== founder?.id && unaddable(account, accounts, exact, found?.id);
      if (problem) note(row.place, problem.text);
    }
    // In an old file, somebody who was added later is missing too. It is refused as a whole.
    const gone = serverChanged === false && !noted(place + ".members") ? leaving?.filter(row => row.workspaceId === found?.id) ?? [] : [];
    if (gone.length && found!.disabled && space.disabled !== false) note(place + ".members", t("the workspace is disabled, so its members cannot be changed. To enable it, write disabled: false"));
    // Whether an administrator is left depends on the other steps too.
    for (const row of gone) for (const { code, text } of row.removalBlockers) if (code !== "last_administrator") note(place + ".members", t("{person} cannot be removed: {text}", { person: memberName(row), text }));
    const roles = new Map([...found?.members ?? [], ...members].filter(({ id }) => !gone.some(({ userId }) => userId === id)).map(row => [row.id, row.role]));
    if ((changes.some(({ was }) => was === "admin") || gone.some(({ role, disabledAt }) => role === "admin" && disabledAt === null)) && !noted(place + ".members") && ![...roles].some(([id, role]) => role === "admin" && people.get(id)?.disabledAt === null))
      note(place + ".members", t("nobody would be left who administers the workspace with an active account. Give another member the role admin"));
  }
  return problems;
}

/** Everything that differs, as steps in the order in which they are possible: whoever gets a role gets it before another one loses it. */
function stepsOf(c: ReslopeClient, compared: Compared, tenants: Workspace[], save: Save, reading: Reading, spaces: Steps, exact: boolean, leaving?: Member[]) {
  const { matched, state, accounts, differences } = compared;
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
  if (leaving) for (const { kind, place, tagGroup, server } of missing(compared)) if (kind === "tagGroup") {
    const name = tagGroup!, label = server as string;
    steps.push({ step: "tagGroup.remove", places: [place], title: () => t("Remove the tag group {name} ({label})", { name, label }), effects: ungrouped({ name, label }), async run() {
      const now = await reading(() => readGroup(c, name));
      if (now.label === null) return false;
      if (now.label !== label) throw halted(t("Nothing was sent for this step: the label of the tag group {name} is {label} now.", { name, label: now.label }));
      return dropGroup(c, save, name, () => readGroup(c, name).then(({ label }) => label === null, () => false));
    } });
  }
  for (const space of matched.workspaces ?? []) {
    const { place, found, name = found?.name } = space, workspace = { id: found?.id ?? null, slug: space.slug!, name: found?.name ?? name! };
    const shownName = () => `${workspace.name} (${workspace.id ?? workspace.slug})`;
    const edit = (step: Step["step"], key: string, title: () => string, effects: string[], change: { name: string } | { disabled: boolean }, done: (row: Workspace) => boolean) =>
      steps.push({ step, places: [place + key], workspace, title, effects, async run() { await sendEdit(c, workspace.id!, change, done); if ("name" in change) workspace.name = change.name; return true; } });
    const founder = people.get(founderOf(space, accounts, spaces, exact)?.id ?? "");
    if (founder) steps.push({ step: "workspace.create", places: [place], workspace, member: { id: founder.id, email: founder.email }, title: () => t("Create the workspace {workspace}", { workspace: shownName() }), effects: founded(person(founder)), unchecked: guests,
      async run() { ({ id: workspace.id } = await save(() => c.createWorkspace(workspace.slug, workspace.name, founder.id), { need: ["id"] })); return true; } });
    if (found?.disabled && space.disabled === false) edit("workspace.enable", ".disabled", () => t("Enable the workspace {workspace}", { workspace: shownName() }), enabled(), { disabled: false }, row => row.disabledAt === null);
    if (found && name !== found.name) edit("workspace.rename", ".name", () => t("Rename the workspace {workspace} to {name}", { workspace: `${found.name} (${found.id})`, name: name! }), [permanent()], { name: name! }, row => row.name === name);

    const roles = roleChanges(space).filter(({ id }) => id !== founder?.id), after = new Map(found?.members.map(row => [row.id, row.role]));
    /** Whether an active administrator with a verified address is left. More about who can sign in cannot be said here. */
    const verified = () => [...after].some(([id, role]) => { const row = people.get(id); return role === "admin" && row?.disabledAt === null && row.emailVerified && !!row.email; });
    const unverified = () => verified() ? [] : [t("Then no active administrator of this workspace has a verified address. While sign-in is restricted, an account without one may be unable to sign in.")];
    for (const { id, role, was, place } of [...roles.filter(({ was }) => was !== "admin"), ...roles.filter(({ was }) => was === "admin")]) {
      after.set(id, role);
      const alone = was === "admin" ? unverified() : [];
      const account = people.get(id)!, words = () => ({ person: person(account), workspace: shownName(), role: roleName(role) });
      steps.push({ step: was === null ? "member.add" : "member.role", places: [place + ".role"], workspace, member: { id, email: account.email },
        title: () => was === null ? t("Add {person} to {workspace} as {role}", words()) : t("Change the role of {person} in {workspace} to {role}", words()),
        effects: was === null ? joins(role) : role === "admin" ? [administers()] : [...demoted(), ...alone], unchecked: guests,
        async run() {
          const target = { id: workspace.id!, name: workspace.name }, known = await reading(() => membersOf(c, target)), before = known.find(({ userId }) => userId === id) ?? outsider(account, target.id);
          if (before.role === role) return false;
          if (before.role !== was) throw halted(t("Nothing was sent for this step: in {workspace}, {person} is {role} now.", { ...words(), role: roleName(before.role) }));
          const adding = was === null ? { email: await addressOf(c, account, target.id, exact), known, exact } : undefined;
          try { return (await sendMember(c, target, { before, role, adding })).changed; }
          catch (error) {
            // From membershipRefusal in src/lib/access/membership.ts, which says tenant.
            if (!answer(error)?.message.startsWith("Guest accounts cannot be added to a tenant")) throw error;
            throw new CliError(t("{person} is a guest account. A guest cannot be added to a workspace or get a role in it.", words()), EXIT.failed, { code: "guest_account" });
          }
        } });
    }
    for (const row of leaving?.filter(({ workspaceId }) => workspaceId === found?.id) ?? []) {
      const { userId: id, email } = row, words = () => ({ person: memberName(row), workspace: shownName() });
      after.delete(id);
      steps.push({ step: "member.remove", places: [place + ".members"], workspace, member: { id, email }, title: () => t("Remove {person} from {workspace}", words()), effects: [...removed(row), ...row.role === "admin" ? unverified() : []],
        async run() {
          const target = { id: workspace.id!, name: workspace.name }, now = (await reading(() => membersOf(c, target))).find(({ userId }) => userId === id);
          if (!now) return false;
          const reason = now.role !== row.role ? t("in {workspace}, {person} is {role} now.", { ...words(), role: roleName(now.role) }) : now.removalBlockers.length ? [t("{person} cannot be removed from {workspace} any more:", words()), ...now.removalBlockers.map(({ text }) => text)].join(" ") : undefined;
          if (reason) throw halted(t("Nothing was sent for this step: {reason}", { reason }));
          return (await sendMember(c, target, { before: now, role: null })).changed;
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

  admin.command("apply").description(t("Change the server to what a file of \"admin export\" says. Without --prune it removes nobody"))
    .argument("<file>", t("YAML or JSON file, or - to read standard input"))
    .option("--dry-run", t("show every step and what it does, and send no change")).option("--yes", t("do it without asking"))
    .option("--prune", t("also remove members and tag groups that are missing from a list in the file; the file needs its revision"))
    .addHelpText("after", t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. What the file does not mention stays as it is. The whole file is checked first; then the steps are sent one by one, and it stops at the first that fails. Exit codes: 0 done or nothing to do, 2 the file is wrong, 4 the server changed since the export or meanwhile, 5 something was saved, but not everything. A file with an old revision is refused only if it would change something. The answer lists what is done, what failed and what is not done. Nothing is undone.") + " " + t("--prune takes the members out of a workspace whom its list of members in the file does not name, and removes the tag groups that tagGroups does not name. Without such a list everything stays, and it never deletes a workspace, an account or an artifact."))
    .action(async (name: string, { dryRun, yes, prune }: { dryRun?: true; yes?: true; prune?: true }) => {
      const confirm = confirmation(yes ?? dryRun), read = await openFile(session, c => search(c, ""), name, prune);
      const look = oneLine(t("See what differs before you decide: {command}", { command: next("admin diff", name === "-" ? "FILE" : name) }));
      const fresh = prune ? "\n" + t("To go on, export again and make your change in the new file. Do not only copy the new revision into this file: --prune would then also remove whoever was added meanwhile.") : "";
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
          const found = await read(c), { tenants } = await c.workspaces(), exact = await c.takesExactAccount(), leaving = prune && await leavers(c, found, spaces), problems = await check(c, found, spaces, exact, leaving);
          const steps = problems.length ? [] : stepsOf(c, found, tenants, careful, reading, spaces, exact, leaving);
          return { found, problems, steps, facts: JSON.stringify([found.state, steps.map(view)]) };
        }
        const { found, problems, steps, facts } = await plan(), { server, revision, serverChanged } = found;
        if (problems.length) throw wrong(problems);
        /** With problems the comparison knows only a part of the file, so it is left out. */
        const state = (now?: Compared) => {
          const { differences, onlyOnServer } = now && !now.problems.length ? now : { differences: null, onlyOnServer: null };
          return { server, revision: now?.revision ?? null, problems: now?.problems ?? null, differences, onlyOnServer, invalidSettings: now?.state.invalidSettings ?? null };
        };
        /** Null if a removal had no clear answer. */
        const counted = (peopleRemoved: number | null) => prune && { peopleRemoved };
        const stays = (compared: Compared, ran?: true) => {
          const { problems, state: { invalidSettings } } = compared, covered = problems.length ? [] : missing(compared);
          // Before the run, what --prune removes is among the steps.
          const onlyOnServer = prune ? compared.onlyOnServer.filter(row => !covered.includes(row)) : compared.onlyOnServer;
          if (problems.length) return say([t("The file does not fit the server any more, so the two could not be compared:"), ...problems.map(line => "  " + line)]);
          if (onlyOnServer.length) say([count(onlyOnServer.length, "Not in the file, so it stays: {n}", "Not in the file, so they stay: {n}")]);
          for (const row of onlyOnServer) io.out(line(row, shown(row.kind, row.server)));
          if (prune && ran && covered.length) {
            say([t("Not in the file, but still on the server or there again: {n}", { n: covered.length })]);
            for (const row of covered) io.out(line(row, shown(row.kind, row.server)));
          }
          if (!prune && covered.length) say([t("--prune removes the members and tag groups that are missing from a list in the file.")]);
          say(invalidSettings.map(unusable));
        };
        if (!steps.length) return emit({ changed: false, done: [], failed: null, notDone: [], ...counted(0), ...state(found) }, () => { say([t("No differences. Nothing was sent.")]); stays(found); });
        if (serverChanged) throw new CliError(t("Nothing was sent. The server is not as it was when this file was exported.") + " " + look + (prune ? fresh + " " + t("A run of this file that stopped partway usually changes the revision too.") : "\n" + t("Then export again and make your change there, or take the line \"revision\" out of the file to apply it to the server as it is now.")), EXIT.changed, { next: name === "-" ? null : next("admin diff", name) });

        const views = steps.map(view), leaving = removals(steps);
        const headline = prune ? [leaving ? count(leaving, "{n} person is removed from a workspace and loses access.", "{n} people are removed from a workspace and lose access.") : t("Nobody is removed from a workspace.")] : [];
        if (dryRun) {
          const notChecked = [...new Set(steps.flatMap(({ unchecked }) => unchecked ?? []))].join(" ") || undefined;
          return emit({ changed: true, dryRun, done: [], failed: null, notDone: views, notChecked, ...counted(leaving), ...state(found) }, () => {
            say([t("Nothing was sent. This would happen, in this order:"), ...headline, ...lines(views), ...notChecked ? [t("Not checked: {line}", { line: notChecked })] : []]);
            stays(found);
          });
        }
        await confirm([...headline, t("Change the server {server} as the file says?", { server }), ...lines(views),
          prune ? t("Everything else that the file does not mention stays as it is. No workspace, account or artifact is deleted.") : t("What the file does not mention stays as it is. Nobody is removed.")]);
        if (!yes && (await plan()).facts !== facts) throw new CliError(t("Nothing was changed. The server is not as you saw it any more.") + " " + look + fresh, EXIT.changed);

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
        const left = failed?.step === "member.remove" && failed.maybeSaved && !saved ? null : removals([...done.filter(row => row.changed), ...failed && saved ? [failed] : []]);
        emit({ changed: changed || (failed?.maybeSaved ? null : false), done, failed, notDone, ...counted(left), ...state(now) }, () => {
          if (prune && left !== null) say([left ? count(left, "This run removed {n} person from a workspace, who lost access.", "This run removed {n} people from a workspace, who lost access.") : t("This run removed nobody from a workspace.")]);
          const idle = done.filter(row => !row.changed).map(row => ({ ...row, effects: [], title: row.title + ": " + t(row.step.endsWith(".remove") ? "already gone, this step changed nothing" : "it was so already, this step changed nothing") }));
          say([...part("Done:", done.filter(row => row.changed)), ...part("Not needed any more:", idle), ...part(saved ? "Saved, but it is not as asked now, or could not be checked:" : failed?.maybeSaved ? "Failed, but it may have been saved:" : "Failed:", failed ? [failed] : []), ...part("Not done:", notDone),
            ...now ? [t("Revision of the server now: {revision}", { revision: now.revision })] : []]);
          if (now) stays(now, true);
        });
        if (failure && !changed) throw prune && problem!.exit !== EXIT.signIn ? new CliError(problem!.message + fresh, problem!.exit, { cause: failure.error, code: problem!.code }) : failure.error;
        if (problem) throw new CliError([t("The file was applied only in part."), problem.message, ...problem.message.includes(look) ? [] : [look]].join("\n") + fresh, EXIT.partly, { cause: failure!.error });
        if (!now) io.err(t("The server confirmed every step, but reading it again failed.") + " " + look);
        else if (now.problems.length) throw new CliError(t("The server confirmed every step, but the file does not fit it any more, so the two could not be compared: somebody else may have changed it.") + " " + look + fresh, EXIT.changed);
        else if (now.differences.length || prune && missing(now).length) throw new CliError(t("The server confirmed every step, but it differs from the file again: somebody else may have changed it.") + " " + look + fresh, EXIT.changed);
      });
    });
}
