/** `reslope admin`: the state of the server, its log of administrative actions, and its accounts. */
import { InvalidArgumentError, Option } from "commander";
import { quote, range } from "./arguments.js";
import type { Session } from "./cli.js";
import type { AdminAccount, AdminLogRow, ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";

const who = "From the command line, only the operator token administers a server: put its RESLOPE_PUBLISH_API_TOKEN into RESLOPE_TOKEN. Accounts with a verified address in RESLOPE_ADMIN_EMAILS administer it in the browser.";
const PAGE = 200;

/** What an administrator needs of an account. The server sends more. */
function accountView({ id, email, emailVerified, displayName, isAdmin, tenantId, memberships, siteCount, byteTotal, lastLoginAt, disabledAt, disabledReason }: AdminAccount) {
  return { id, email, emailVerified, displayName, isAdmin, defaultWorkspaceId: tenantId, workspaces: memberships.map(({ id, name }) => ({ id, name })),
    artifactCount: siteCount, storageBytes: byteTotal, lastLoginAt, disabledAt, disabledReason };
}
/** The server still says site in the log. */
const artifactWord = (text: string) => text.replace(/^site(?=\.|$)/, "artifact");
const logView = ({ id, createdAt, action, actorKind, actorUserId, targetKind, targetId, reason, ip }: AdminLogRow) =>
  ({ id, createdAt, action: artifactWord(action), actorKind, actorUserId, targetKind: artifactWord(targetKind), targetId, reason, ip });

function size(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let unit = 0;
  for (; bytes >= 1024 && unit < units.length - 1; unit++) bytes /= 1024;
  return (unit && bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)) + units[unit];
}
const when = (ms: number) => new Date(ms).toISOString();
const count = (n: number, one: string, many: string) => t(n === 1 ? one : many, { n });

function logLine(row: AdminLogRow) {
  const { createdAt, action, actorKind, actorUserId, targetKind, targetId, reason } = logView(row);
  const actor = actorKind === "token" ? t("operator token") : actorKind === "system" ? t("the server itself") : actorUserId ?? "?";
  return [when(createdAt), action, targetKind + " " + targetId, t("by {actor}", { actor }), reason ?? ""].map(oneLine).join("\t").trimEnd();
}
const accountName = ({ id, email, displayName }: AdminAccount) => oneLine(`${email || displayName || "?"} (${id})`);
function accountLine({ id, email, emailVerified, displayName, isAdmin, tenantId, memberships, siteCount, byteTotal, lastLoginAt, disabledAt, disabledReason }: AdminAccount) {
  return [id, (email || t("(no address)")) + (email && !emailVerified ? " " + t("(unverified)") : ""), displayName || t("(no name)"),
    t("workspace {name}", { name: memberships.find(row => row.id === tenantId)?.name ?? tenantId ?? "-" }),
    count(siteCount, "{n} artifact", "{n} artifacts"), size(byteTotal), lastLoginAt ? t("last sign-in {date}", { date: when(lastLoginAt) }) : t("never signed in"),
    ...isAdmin ? [t("administrator")] : [], ...disabledAt ? [t("disabled {date}: {reason}", { date: when(disabledAt), reason: disabledReason ?? t("(no reason)") })] : []].map(oneLine).join("\t");
}

/** Everybody the search finds. An account that signs in meanwhile moves between the pages, so the number has to fit. */
async function search(c: ReslopeClient, q: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const found = new Map<string, AdminAccount>();
    let read = 0, total: number;
    do {
      const page = await c.adminUsers({ q, limit: PAGE, offset: read });
      total = page.total;
      read += page.users.length;
      for (const user of page.users) found.set(user.id, user);
    } while (read < total);
    if (found.size === total) return [...found.values()];
  }
  throw new CliError("The list of accounts kept changing while it was read. Try again.", EXIT.changed);
}
/** The search takes 200 characters and finds parts of names too, so the whole address is compared here. */
const searchText = (email: string | null) => email?.slice(0, PAGE) ?? "";

/**
 * What disableUser, enableUser and changeDefaultTenant do on the server, and the code that reads what they save:
 * src/lib/{admin,db-accounts,organisations,oidc-callback}.ts and src/lib/application/collection-reader.ts.
 */
const disabling = (reason: string) => [
  t("Every sign-in, personal token and connected app of this person stops working."),
  t("They cannot sign in. When they try, they see the reason: {reason}", { reason }),
  t("Their artifacts stay, with their links. The page of a folder or library they share is closed until the account is enabled."),
  t("Enabling the account later does not bring the sign-ins, tokens and connected apps back."),
];
const enabling = () => [
  t("They can sign in again, and the folders and library they share open again. Disabling had not touched their workspaces, roles and artifacts."),
  t("Earlier sign-ins, personal tokens and connected apps stay ended: they sign in and connect again."),
];

export function administration({ program, io, client, emit, json, next, confirmation }: Session) {
  const say = (lines: string[]) => lines.forEach(line => io.out(oneLine(line)));
  const admin = program.command("admin").description(t("Administer the server: its state, the log of administrative actions, and accounts. Needs the operator token of the server"));

  /** Only the server decides who may. Signing in does not help, so a refusal does not advise it. */
  async function asAdmin<T>(work: (c: ReslopeClient) => Promise<T>) {
    const c = client(false, false);
    if (!c.authenticated) throw new CliError(who, EXIT.signIn, { next: null });
    try { return await work(c); }
    catch (error) {
      if (answer(error)?.status !== 401) throw error;
      const refused = answer(error)!.code ?? await c.refusal();
      const lines = [describe(error).message, ...refused ? [t("{base} does not accept this token.", { base: c.baseUrl })] : [], t(who)];
      throw new CliError(lines.join("\n"), refused ? EXIT.signIn : EXIT.failed, { cause: error, code: refused ?? "administrator_required", denied: false, next: null });
    }
  }

  /** The one account that somebody means with an email address or a user ID. */
  async function account(c: ReslopeClient, person: string) {
    const name = person.trim(), email = name.includes("@") ? name.toLowerCase() : null;
    if (!name) usage("Name the account by its email address or user ID");
    const found = (await search(c, searchText(email))).filter(row => email === null ? row.id === name : row.email?.toLowerCase() === email);
    if (!found.length) throw new CliError(t("No account has the {kind} {name}", { kind: email ? "address" : "ID", name }), EXIT.failed,
      { code: "not_found", next: next("admin users list" + (email ? " --query=" + quote(email.split("@")[0]) : "")) });
    if (found.length > 1) throw new CliError([t("{count} accounts have the address {name}. Name one of them by its user ID:", { count: found.length, name }), ...found.map(accountLine)].join("\n"),
      EXIT.usage, { code: "several_accounts" });
    return found[0];
  }

  /** Sends a change. Without a clear answer nobody knows whether it was saved. */
  async function save<T extends object>(send: () => Promise<T>) {
    try {
      const saved = await send();
      if (!Object.keys(saved).length) throw new Error(t("The server sent an empty answer."));
      return saved;
    }
    catch (error) {
      const status = answer(error)?.status;
      if (status !== undefined && status < 500 && status !== 408) throw error;
      throw new CliError(describe(error).message + "\n" + t("The server did not confirm the change, so it may have been saved. You can repeat the command: what is already so stays as it is."), undefined, { cause: error });
    }
  }

  interface Report { title: string; before: AdminAccount; after: AdminAccount; effects: string[]; dryRun?: true; unchecked?: string }
  function report({ title, before, after, effects, dryRun, unchecked }: Report) {
    emit({ account: accountView(after), changed: true, before: accountView(before), effects, dryRun, ...dryRun && unchecked && { notChecked: unchecked } }, () => {
      if (dryRun) say([t("Nothing was sent. This would happen:")]);
      say([title + ": " + accountName(after), ...effects.map(line => "  " + line), ...dryRun && unchecked ? [t("Not checked: {line}", { line: unchecked })] : []]);
    });
  }
  const unchanged = (row: AdminAccount, note?: string) => emit({ account: accountView(row), changed: false }, () => {
    io.out(t("Nothing changed: {account}", { account: accountLine(row) }));
    if (note) say([note]);
  });

  admin.command("status").description(t("Show accounts, artifacts, storage, warnings and errors of the server's setup, and the last administrative actions"))
    .addHelpText("after", t("Warnings and errors of the setup do not change the exit code: it is 0 when the server answered. With --json, look at runtime.warnings and runtime.errors."))
    .action(() => asAdmin(async c => {
      const { overview, runtime, recent } = await c.adminOverview();
      const { users, disabledUsers, sites, anonymousSites, takenDownSites, deletedSites, byteTotal } = overview;
      const { lines, warnings, errors } = runtime;
      emit({ accounts: { total: users, disabled: disabledUsers }, artifacts: { total: sites, withoutOwner: anonymousSites, takenDown: takenDownSites, deleted: deletedSites },
        storageBytes: byteTotal, runtime: { errors, warnings, lines }, recent: recent.map(logView) }, () => {
        say([
          t("Accounts: {users}, {disabled} of them disabled", { users, disabled: disabledUsers }),
          t("Artifacts: {sites}, {anonymous} of them without an owner and {takenDown} taken down. Deleted and recoverable: {deleted}",
            { sites, anonymous: anonymousSites, takenDown: takenDownSites, deleted: deletedSites }),
          t("Storage: {size}, with older versions and recoverable artifacts", { size: size(byteTotal) }),
          ...errors.map(line => t("Error: {line}", { line })), ...warnings.map(line => t("Warning: {line}", { line })),
          ...errors.length + warnings.length ? [] : [t("No warnings or errors in the setup.")],
          t("Setup:"), ...lines.map(line => "  " + line),
          t(recent.length ? "Last administrative actions:" : "No administrative actions yet."),
        ]);
        for (const row of recent) io.out("  " + logLine(row));
      });
    }));

  admin.command("log").description(t("Show what administrators did on this server, newest first"))
    .option("--target <id>", t("only this account (user ID or email address), or this artifact or maintenance task (ID as the log shows it)"))
    .option("--limit <n>", t("how many entries (1-500, default 100)"), range(500, "limit must be an integer from 1 to 500"))
    .addHelpText("after", t("The log has no pages. To see older entries, use --limit 500 or name a --target. A change of somebody's default workspace is recorded with that workspace, not here."))
    .action(({ target, limit = 100 }: { target?: string; limit?: number }) => asAdmin(async c => {
      if (target !== undefined && !target.trim()) usage("--target needs an ID or an email address");
      const targetId = target?.includes("@") ? (await account(c, target)).id : target?.trim();
      const { entries } = await c.adminLog(targetId, limit), full = entries.length >= limit;
      emit({ target: targetId ?? null, entries: entries.map(logView), olderMayExist: full }, () => {
        if (!entries.length) say([t("No entries.")]);
        for (const row of entries) io.out(logLine(row));
      });
      if (full) io.err(limit < 500 ? t("There may be older entries: {command}", { command: next(["admin log --limit 500", ...targetId ? ["--target=" + quote(targetId)] : [], ...json() ? ["--json"] : []].join(" ")) })
        : t("There may be older entries. The server shows at most 500; --target narrows them down."));
    }));

  const users = admin.command("users").description(t("Find accounts, disable and enable them, and set their default workspace"));
  const person = t("email address or user ID");
  users.command("list").description(t("List accounts with their workspaces, number of artifacts, storage, last sign-in and state"))
    .option("--query <text>", t("only accounts with this text in their address or name"))
    .addOption(new Option("--sort <order>", t("last sign-in, storage or number of artifacts, highest first (default recent)")).choices(["recent", "storage", "artifacts"]))
    .option("--disabled", t("only disabled accounts"))
    .option("--limit <n>", t("accounts per page (1-200, default 50)"), range(PAGE, "limit must be an integer from 1 to 200"))
    .option("--cursor <cursor>", t("nextCursor from the previous page; keep the other options"), value => {
      if (/^\d{1,9}$/.test(value)) return Number(value);
      throw new InvalidArgumentError(t("cursor must be the nextCursor of a page"));
    })
    .action(({ query, sort, disabled, limit = 50, cursor = 0 }: { query?: string; sort?: "recent" | "storage" | "artifacts"; disabled?: true; limit?: number; cursor?: number }) => asAdmin(async c => {
      const { users, total } = await c.adminUsers({ q: query, sort: sort === "artifacts" ? "sites" : sort, disabled: disabled && 1, limit, offset: cursor });
      const end = cursor + users.length, more = users.length > 0 && end < total;
      // Behind the last page the server does not know the total.
      emit({ accounts: users.map(accountView), total: users.length || !cursor ? total : null, nextCursor: more ? String(end) : null }, () => {
        say([users.length ? t("Accounts {from} to {end} of {total}:", { from: cursor + 1, end, total }) : t("No accounts match.")]);
        for (const user of users) io.out(accountLine(user));
      });
      const flags = [...query === undefined ? [] : ["--query=" + quote(query)], ...sort ? ["--sort " + sort] : [], ...disabled ? ["--disabled"] : [], "--limit " + limit, "--cursor " + end, ...json() ? ["--json"] : []];
      if (more) io.err(t("Next page: {command}", { command: next(["admin users list", ...flags].join(" ")) }));
    }));

  /** Disables or enables. The server refuses what is already so, also when somebody else was faster. */
  async function setDisabled(c: ReslopeClient, before: AdminAccount, disabled: boolean, reason?: string) {
    try {
      const { user: { disabledAt, disabledReason } } = await save(() => c.setUserDisabled(before.id, disabled, reason));
      if (disabled !== (disabledAt !== null)) throw new CliError([
        disabled ? t("The account was disabled, and somebody else enabled it again.") : t("The account was enabled, and somebody else disabled it again: {reason}", { reason: disabledReason ?? t("(no reason)") }),
        t("Earlier sign-ins, personal tokens and connected apps stay ended."),
      ].join(" "), EXIT.changed);
      return { row: { ...before, disabledAt, disabledReason }, changed: true };
    } catch (error) {
      if (answer(error)?.status !== 400) throw error;
      const row = (await search(c, searchText(before.email))).find(other => other.id === before.id);
      if (!row || disabled !== (row.disabledAt !== null)) throw error;
      return { row, changed: false };
    }
  }
  const checkReason = (value: string) => {
    const reason = value.trim();
    if (reason && reason.length <= 500) return reason;
    throw new InvalidArgumentError(t("give a reason of 1 to 500 characters"));
  };

  users.command("disable").description(t("Disable an account: end every sign-in, token and connected app of the person, and refuse new ones"))
    .argument("<person>", person).requiredOption("--reason <text>", t("why; the person sees it when they try to sign in, and the log keeps it"), checkReason)
    .option("--dry-run", t("show the account and what would happen, and send no change")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. Artifacts stay online, with their links. Enabling the account later does not bring the sign-ins, tokens and apps back. The server refuses to disable an administrator (a verified address in RESLOPE_ADMIN_EMAILS) and the only active administrator of a workspace."))
    .action((name: string, { reason, dryRun, yes }: { reason: string; dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun);
      return asAdmin(async c => {
        const before = await account(c, name), effects = disabling(reason), title = t("Disabled");
        const kept = t("The new reason was not saved: the account keeps the one it has.");
        if (before.disabledAt !== null) return unchanged(before, before.disabledReason === reason ? undefined : kept);
        if (dryRun) {
          if (before.isAdmin) throw new CliError(t("The server would refuse this: {account} is an administrator of the server. Remove the address from RESLOPE_ADMIN_EMAILS first.", { account: accountName(before) }), EXIT.failed, { code: "is_administrator" });
          return report({ title, before, after: { ...before, disabledAt: Date.now(), disabledReason: reason }, effects, dryRun,
            unchecked: t("The server refuses this for the only active administrator of a workspace.") });
        }
        await confirm([t("Disable {account}?", { account: accountName(before) }), ...effects]);
        // Somebody may take the time to answer, and an address can move to another account meanwhile.
        const now = yes ? before : await account(c, name);
        if (now.id !== before.id) throw new CliError(t("{name} belongs to another account now: {account}. Nothing was changed.", { name, account: accountName(now) }), EXIT.changed);
        const { row, changed } = await setDisabled(c, before, true, reason);
        if (changed) report({ title, before, after: row, effects });
        else unchanged(row, row.disabledReason === reason ? undefined : kept);
      });
    });

  users.command("enable").description(t("Let a disabled account sign in again. Earlier sign-ins, tokens and connected apps stay ended"))
    .argument("<person>", person).option("--reason <text>", t("why, for the log"), checkReason)
    .option("--dry-run", t("show the account and what would happen, and send no change"))
    .action((name: string, { reason, dryRun }: { reason?: string; dryRun?: true }) => asAdmin(async c => {
      const before = await account(c, name), effects = enabling(), title = t("Enabled");
      if (before.disabledAt === null) return unchanged(before);
      if (dryRun) return report({ title, before, after: { ...before, disabledAt: null, disabledReason: null }, effects, dryRun });
      const { row, changed } = await setDisabled(c, before, false, reason);
      if (changed) report({ title, before, after: row, effects });
      else unchanged(row);
    }));

  users.command("set-workspace").description(t("Set the workspace where new artifacts of an account go when they name no other"))
    .argument("<person>", person).argument("<workspace-id>", t("ID of the workspace"))
    .option("--dry-run", t("show the account and what would happen, and send no change"))
    .addHelpText("after", t("The person joins the workspace as a member if they are not in it. Other memberships, roles and existing artifacts stay as they are. Guests can only have the shared workspace, init."))
    .action((name: string, id: string, { dryRun }: { dryRun?: true }) => asAdmin(async c => {
      const before = await account(c, name), member = before.memberships.some(row => row.id === id);
      if (before.tenantId === id && member) return unchanged(before);
      const { tenants } = await c.workspaces(), target = tenants.find(row => row.id === id);
      // Artifacts without an owner live in "anonymous". It has no members.
      const open = tenants.filter(row => !row.disabledAt && row.id !== "anonymous");
      if (!target || !open.includes(target)) {
        const names = open.slice(0, 20).map(row => oneLine(`${row.id} (${row.name})`)).join(", ") + (open.length > 20 ? ", …" : "");
        throw new CliError(t(target ? "The workspace {id} cannot be anybody's default: it is disabled or has no members. Others: {names}" : "This server has no workspace with the ID {id}. It has: {names}", { id, names }),
          EXIT.failed, { code: target ? "workspace_unavailable" : "not_found" });
      }
      const joins = (added: boolean) => [
        t("New artifacts of this person go to {name} when they name no other workspace.", { name: target.name }),
        ...added ? [t("The person joins {name} as a member and gets the access its members have.", { name: target.name })] : [],
        t("Their other memberships, their roles and the artifacts they already have stay as they are."),
        ...before.disabledAt === null ? [] : [t("The account stays disabled.")],
      ];
      const after = { ...before, tenantId: id, memberships: member ? before.memberships : [...before.memberships, { id, name: target.name }] };
      const title = t("Default workspace {name} ({id})", { name: target.name, id });
      if (dryRun) return report({ title, before, after, effects: joins(!member), dryRun,
        ...id !== "init" && { unchecked: t("The server refuses this for a guest account.") } });
      const { membershipAdded } = await save(() => c.setDefaultWorkspace(before.id, id));
      report({ title, before, after, effects: joins(membershipAdded) });
    }));
}
