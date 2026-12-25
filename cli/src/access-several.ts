/** `reslope access set` and `access show` for several artifacts, and `reslope defaults`: the sharing my new artifacts start with. */
import { InvalidArgumentError, Option, type Command } from "commander";
import { quote, reads } from "./arguments.js";
import { audienceHelp, audiences, audienceText, opensFurther, ourWord, serverWord, type Audience } from "./audience.js";
import type { Session } from "./cli.js";
import type { FollowedPolicy, ReslopeClient, SharingDefaults, SharingPreview } from "./client.js";
import { impact, linksStay, originText, policyText, samePolicy, STATES, type Tools } from "./folder-sharing.js";
import { oneLine, t } from "./i18n.js";
import { mainLinkCommands, type MainLinkFlags } from "./main-link.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { passcodeOptions } from "./share-links.js";
import { among } from "./workspace.js";

/** From src/lib/application/account/sharing-batch.ts. */
const TOGETHER = 12;
export interface Flags { audience?: Audience; comments?: "on" | "off"; dryRun?: true; yes?: true }
type Workspace = { id: string; name: string };

export const policyView = ({ audience, comments }: FollowedPolicy) => ({ audience: ourWord(audience), comments });
const list = (slugs: string[]) => slugs.map(oneLine).join(", ");
/** Each artifact once, checked before anything is sent. */
function distinct(names: string[], max: number) {
  const slugs = [...new Set(names)];
  if (slugs.some(slug => !slug.trim())) usage("An artifact identifier is empty");
  if (slugs.length > max) usage(t("At most {max} artifacts at once; these are {n}", { max, n: slugs.length }));
  return slugs;
}
export const policyOptions = (command: Command, choices: string[] = audiences) => command
  .addOption(new Option("--audience <who>", t("who can open it; left out, it stays as it is")).choices(choices))
  .addOption(new Option("--comments <state>", t("whether readers may comment; left out, it stays as it is")).choices(["on", "off"]));
export const changeOptions = (command: Command) => command
  .option("--dry-run", t("show what would change, and change nothing")).option("--yes", t("do it without asking"));

export const existingStay = () => t("Artifacts that exist already keep their access. One gets the defaults of that moment only when it stops following a shared folder or library, or when its default sharing is restored.");

export function severalCommands(session: Session, tools: Tools) {
  const { say, settle } = tools, { program, client, emit, next, confirmation } = session, access = program.commands.find(command => command.name() === "access")!;

  /** The server refuses all of them and does not say which one it means, so each is looked at alone. */
  async function explain(c: ReslopeClient, slugs: string[], error: unknown): Promise<never> {
    const refused = (error: unknown) => { const { status, code } = answer(error) ?? {}; return code !== "insufficient_scope" && (status === 403 || status === 404) ? status : undefined; };
    if (!refused(error)) throw error;
    const problems: string[] = [];
    for (const slug of slugs) await c.changeAccess([slug], {}).catch(reason => {
      const status = refused(reason);
      if (!status) throw reason;
      problems.push(oneLine(t(status === 404 ? "{slug}: it is not there" : "{slug}: you may not change who can open it, or your sign-in only allows reading", { slug })));
    });
    if (!problems.length) throw error;
    throw new CliError([t("Nothing was changed."), ...problems].join("\n"), EXIT.failed, { cause: error });
  }

  passcodeOptions(changeOptions(policyOptions(access.command("set").description(t("Change who can open several artifacts, or their comments, together or not at all"))
    .argument("<slug...>", t("artifact identifiers, up to 12; with --audience passcode only one")), [...audiences, "passcode"])))
    .option("--discover", t("with --audience unlisted: list them in Discover too, which is the same as public")).option("--no-discover", t("with --audience unlisted: not in Discover, as without this option"))
    .addHelpText("after", "\n" + t("Audiences:") + "\n" + audienceHelp() + "\n  passcode  " + t("anyone who has the link and the passcode; for one artifact, with --out or --show-passcode") + "\n\n" + t("It always shows first how each artifact changes. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. An artifact that changes counts as set by hand from then on, so it no longer follows its folder, your library or your defaults. Exit code 4: something changed meanwhile, and nothing was saved. Independent links (access links) stay as they are."))
    .action(async (names: string[], { audience, comments, discover, dryRun, yes, ...place }: Omit<Flags, "audience"> & MainLinkFlags & { audience?: Audience | "passcode"; discover?: boolean }) => {
      const slugs = distinct(names, TOGETHER), open = audience === "unlisted" || audience === "public";
      if (discover !== undefined && (!open || audience === "public" && !discover)) usage("--discover and --no-discover are for --audience unlisted; public always means listed in Discover");
      if (audience === "passcode") {
        if (slugs.length > 1) usage("--audience passcode is for one artifact at a time, because each has a passcode of its own");
        return setOne(slugs[0], { audience, comments }, { ...place, dryRun, yes });
      }
      if (place.out !== undefined || place.showPasscode) usage("--out and --show-passcode are for --audience passcode");
      if (!audience && !comments) usage("Give at least one of --audience and --comments");
      const confirm = confirmation(yes ?? dryRun), c = client(), listInDiscover = open ? audience === "public" || !!discover : undefined;
      const changes = { audience: open ? "anyone" : audience && serverWord(audience), comments: comments && comments === "on", listInDiscover };
      const look = (change: typeof changes | object) => c.changeAccess(slugs, change).catch(error => explain(c, slugs, error));
      if (audience === "team" && !(await look({})).canSelectOrganization) usage("team is not possible: your account or one of the artifacts is in no workspace of an organization. Choose another --audience, for example login for every signed-in person");
      const found = await look(changes), complete = String(found.items?.map(row => row.slug).sort()) === String([...slugs].sort());
      const changing = complete ? found.items.filter(row => !samePolicy(row.policy, row.after)) : undefined;
      const preview = { ...found, unchanged: slugs.length - (changing?.length ?? 0), excluded: 0,
        items: changing?.map(({ slug, title, policy, after }) => ({ slug, title, before: policy, after, source: "manual", sourceName: null })) } as SharingPreview;
      const { lines, details } = await impact(c, preview, Object.fromEntries((changing ?? []).map(row => [row.slug, row])));
      if (!changing!.length) return emit({ ...details, changed: false, dryRun }, () => say([t("Nothing changed. It is so already: {slugs}", { slugs: list(slugs) })]));
      const stopFollowing = changing!.filter(row => row.source !== "manual").map(row => row.slug);
      const effects = [...stopFollowing.length ? [t("Set by hand from now on, so they no longer follow a folder, the library or defaults: {slugs}", { slugs: list(stopFollowing) })] : [], linksStay()];
      const what = [...audience ? [audienceText(listInDiscover ? "public" : serverWord(audience))] : [], ...comments ? [t(comments === "on" ? "comments on" : "comments off")] : []].join(", ");
      const title = t("Change the access of {slugs}: {what}", { slugs: list(changing!.map(row => row.slug)), what });
      if (!dryRun) {
        // access show knows only my own artifacts. For others, the same change as a preview says whether it was saved.
        const { states } = await c.sharingSummary(slugs), flags = [...audience ? ["--audience=" + (listInDiscover ? "public" : audience)] : [], ...comments ? ["--comments=" + comments] : [], "--dry-run"];
        const command = next(slugs.every(slug => Object.hasOwn(states, slug)) ? "access show" : ["access set", ...flags].join(" "), ...slugs);
        await confirm([title + "?", ...lines, ...effects]);
        await settle(() => c.changeAccess(slugs, changes, found.confirmation), "applied", command);
      }
      emit({ ...details, stopFollowing, effects, changed: true, dryRun }, () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], title, ...lines, ...effects]));
    });

  reads(access.command("show")).description(t("Show who can open my artifacts, whether readers may comment, and where that comes from")).argument("<slug...>", t("identifiers of my own artifacts, up to 100"))
    .addHelpText("after", t("It comes from your own choice (manual), a shared folder (folder), your shared library (all) or the sharing defaults (default). What came from the defaults stays when the defaults change. Exit code 5: some are not there or not your own; each is named. For an artifact of somebody else, use access SLUG."))
    .action(async (names: string[]) => {
      const slugs = distinct(names, STATES), { states } = await client().sharingSummary(slugs), notFound = slugs.filter(slug => !Object.hasOwn(states, slug));
      const rows = slugs.filter(slug => !notFound.includes(slug)).map(slug => ({ slug, ...states[slug] })), missing = t("Not there, or not your own: {slugs}", { slugs: list(notFound) });
      if (!rows.length) throw new CliError(missing, EXIT.failed, { code: "not_found" });
      emit({ artifacts: rows.map(({ slug, policy, source, sourceName }) => ({ slug, ...policyView(policy), source, sourceName })), notFound }, () =>
        say(rows.map(({ slug, policy, source, sourceName }) => `${slug}  ${policyText(policy)} (${originText(source, sourceName)})`)));
      if (notFound.length) throw new CliError(missing, EXIT.partly);
    });
  const setOne = mainLinkCommands(session, access, tools);

  const defaults = program.command("defaults").description(t("The access that my new artifacts start with, in each workspace"));
  const facts = () => [
    t("New artifacts that you publish start with it, unless you choose their access when you publish, or your whole library is shared. A copy never opens further than its original, and artifacts of guest accounts stay private."),
    existingStay(),
  ];
  const inWorkspace = (command: Command) => command.option("--workspace <workspace>", t("workspace: ID or slug (default: your default workspace)"), (id: string) => {
    if (id.trim()) return id;
    throw new InvalidArgumentError(t("the workspace is empty"));
  });
  async function find(c: ReslopeClient, id?: string): Promise<Workspace> {
    const { defaultTenant: home, tenants } = await c.sharingWorkspaces(), found = id === undefined ? tenants.find(row => row.id === home?.id) : await among(c, tenants, id, next("workspace list"));
    if (found) return found;
    const named = id !== undefined, head = named ? t("You are in no active workspace with the ID or slug {id}.", { id }) : t(home ? "Your default workspace is disabled." : "You have no default workspace.");
    throw new CliError([head, t("Possible for --workspace: {n}", { n: tenants.length }), ...tenants.map(({ id, name }) => oneLine(`  ${id}  ${name}`))].join("\n"),
      named ? EXIT.failed : EXIT.usage, { code: named ? "not_found" : undefined });
  }
  const place = ({ id, name }: Workspace) => `"${name}" (${id})`;
  const view = ({ id, name }: Workspace, { policy, tenantPolicy, inherited }: SharingDefaults) => ({ workspace: { id, name }, ...policyView(policy), inherited, workspaceDefault: policyView(tenantPolicy) });
  const text = ({ policy, tenantPolicy, inherited }: SharingDefaults) => [t("New artifacts that you publish start with: {policy}", { policy: policyText(policy) }),
    inherited ? t("This is the default of the workspace.") : t("This is your own choice. The default of the workspace: {policy}", { policy: policyText(tenantPolicy) })];

  /** `pick` gives my own choice, or null for the default of the workspace. */
  async function change(id: string | undefined, pick: (now: SharingDefaults) => FollowedPolicy | null, { dryRun, yes }: Flags) {
    const c = client(), workspace = await find(c, id), now = await c.sharingDefaults(workspace.id), own = pick(now), before = view(workspace, now);
    if (own ? !now.inherited && samePolicy(now.policy, own) : now.inherited) return emit({ ...before, changed: false, dryRun }, () => say([t("Nothing changed in {workspace}.", { workspace: place(workspace) }), ...text(now)]));
    const planned: SharingDefaults = { policy: own ?? now.tenantPolicy, tenantPolicy: now.tenantPolicy, inherited: !own }, effects = facts(), opens = ({ policy }: SharingDefaults) => opensFurther(now.policy.audience, policy.audience);
    const title = (after: SharingDefaults) => t("Sharing defaults in {workspace}: {before} -> {after}", { workspace: place(workspace), before: policyText(now.policy), after: policyText(after.policy) }) + (opens(after) ? "; " + t("open to more people") : "");
    if (opens(planned)) await confirmation(yes ?? dryRun)([title(planned) + "?", ...effects]);
    let after = planned;
    if (!dryRun) {
      const command = next("defaults show --workspace=" + quote(workspace.id)), still = view(workspace, await c.sharingDefaults(workspace.id));
      if (JSON.stringify(still) !== JSON.stringify(before)) throw new CliError("Nothing was changed. The defaults changed meanwhile, so look again.", EXIT.changed, { next: command });
      after = await settle(() => c.setSharingDefaults(workspace.id, own), ["policy", "tenantPolicy", "inherited"], command);
    }
    // The server takes no condition with this change, so the default of the workspace can still change between the two.
    if (opensFurther(planned.policy.audience, after.policy.audience)) effects.unshift(t("This is open to more people than was shown before, because somebody changed the default at the same moment."));
    emit({ ...view(workspace, after), changed: true, before, openToMore: opens(after), effects, dryRun }, () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], title(after), ...text(after), ...effects]));
  }
  const asks = t("It asks only if the new default is open to more people; without a terminal and with --json that needs --yes (otherwise exit code 2).");
  inWorkspace(reads(defaults.command("show")).description(t("Show the access that my new artifacts start with, and the default of the workspace"))).addHelpText("after", facts().join(" "))
    .action(async ({ workspace: id }: { workspace?: string }) => {
      const c = client(), workspace = await find(c, id), now = await c.sharingDefaults(workspace.id);
      emit(view(workspace, now), () => say([t("Workspace: {workspace}", { workspace: place(workspace) }), ...text(now)]));
    });
  changeOptions(inWorkspace(policyOptions(defaults.command("set").description(t("Choose the access that my new artifacts start with")))))
    .addHelpText("after", "\n" + t("Audiences:") + "\n" + audienceHelp() + "\n\n" + [...facts(), asks].join(" "))
    .action(async ({ workspace, ...flags }: Flags & { workspace?: string }) => {
      const { audience, comments } = flags;
      if (!audience && !comments) usage("Give at least one of --audience and --comments");
      await change(workspace, ({ policy }) => ({ audience: audience ? serverWord(audience) : policy.audience, comments: comments ? comments === "on" : policy.comments }), flags);
    });
  changeOptions(inWorkspace(defaults.command("clear").description(t("Give up my own choice, so that the default of the workspace counts again")))).addHelpText("after", [...facts(), asks].join(" "))
    .action(({ workspace, ...flags }: Flags & { workspace?: string }) => change(workspace, () => null, flags));
}
