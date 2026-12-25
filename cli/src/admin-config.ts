/** `reslope admin config`: read the live settings of the server, save them, and return them to the environment. */
import type { Command } from "commander";
import { when, type AdminTools } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { AdminSetting, ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT, usage } from "./outcome.js";

/** What to save. Null returns a setting to the environment. */
export type Values = ReadonlyMap<string, string | null>;

const items = (value: string | number) => [...new Set(String(value).toLowerCase().split(/[\s,]+/).filter(Boolean))];
const added = (from: AdminSetting, to: AdminSetting) => items(to.value).filter(item => !items(from.value).includes(item));
/** The order of a list has no meaning. */
const sameValue = (a: AdminSetting, b: AdminSetting) => a.kind === "list" ? !added(a, b).length && !added(b, a).length : a.value === b.value;
/** Whether a setting already is as asked. A saved value that the server cannot use has a time, but counts as the environment. */
const settled = (row: AdminSetting, want: AdminSetting) => row.source === want.source && sameValue(row, want) && (want.source === "console" || row.updatedAt === null);

function settingView({ key, kind, options, value, source, env, envValue, updatedAt }: AdminSetting) {
  const shown = (value: string | number) => kind === "list" ? items(value) : value;
  return { key, kind, value: shown(value), source: source === "console" ? "saved" : "environment", variable: env, environmentValue: shown(envValue), allowed: options ?? null, updatedAt };
}
const text = (value: string | number) => String(value) || t("(empty)");
const origin = ({ source, env }: AdminSetting) => source === "console" ? t("saved on the server") : t("from {env} or its default", { env });
function settingLine(row: AdminSetting) {
  const { key, kind, options, value, source, env, envValue, updatedAt } = row;
  return [key, text(value), origin(row), ...source === "console" ? [t("{env} or its default: {value}", { env, value: text(envValue) })] : [],
    options ? t("allowed: {options}", { options: options.join(", ") }) : kind === "int" ? t("a whole number") : t("a list"),
    ...updatedAt === null ? [] : [source === "console" ? t("changed {date}", { date: when(updatedAt) }) : t("a value saved {date} is not valid and does not count", { date: when(updatedAt) })]].map(oneLine).join("\t");
}

export const readSettings = async (c: ReslopeClient) => (await c.adminSettings()).settings;
/** These settings, in this order. The server's answer is the only list of names. */
function pick(all: AdminSetting[], keys: Iterable<string>) {
  const wanted = [...keys], unknown = wanted.filter(key => !all.some(row => row.key === key));
  if (unknown.length) throw new CliError(t("This server has no setting {keys}. It has: {names}", { keys: unknown.join(", "), names: all.map(row => row.key).join(", ") }), EXIT.usage);
  return wanted.map(key => all.find(row => row.key === key)!);
}
/** What a setting becomes. The server checks the rest: how high a number may be, and each entry of a list. */
function planned(row: AdminSetting, input: string | null): AdminSetting {
  if (input === null) return { ...row, value: row.envValue, source: "environment", updatedAt: null };
  const saved = { ...row, source: "console" as const, updatedAt: Date.now() }, value = input.trim();
  switch (row.kind) {
    case "enum":
      if (row.options && !row.options.includes(value)) usage(t("{key} must be one of: {options}", { key: row.key, options: row.options.join(", ") }));
      return { ...saved, value };
    case "int":
      if (!/^\d+$/.test(value)) usage(t("{key} must be a whole number", { key: row.key }));
      return { ...saved, value: Number(value) };
    default: return { ...saved, value: items(value).join(",") };
  }
}

/**
 * What a new value does, from the code that reads it: src/lib/{sign-in-policy,auth,authz,quota,admin,audit-retention,sharing-sql,main-link}.ts,
 * src/lib/session/index.ts, src/lib/delegation/clients.ts and grants.ts, src/lib/notifications/service.ts.
 * A setting without a text still works; test/cli-coverage.test.ts asks for one.
 */
type Meaning = (now: AdminSetting, before: AdminSetting) => string[];
const quota: Meaning = ({ value }) => [value === 0 ? t("0 means no limit.") : t("Nothing is deleted. Whoever is over the limit cannot publish more until they are below it.")];
export const meanings: Record<string, Meaning> = {
  createPolicy: ({ value }) => [
    value === "open" ? t("Everybody who can reach the server can create artifacts, also without an account.")
      : value === "login" ? t("Only people who are signed in, with their tokens and connected apps, and the operator token can create artifacts. Publishing without an account stops. If the server has no sign-in, only the operator token is left.")
      : t("Only the operator token can create artifacts. People who are signed in, their personal tokens and their connected apps are refused from now on, also for copies and for uploads that are not finished."),
    t("Existing artifacts stay, and whoever may edit one can still save new versions."),
  ],
  anonymousSites: ({ value }) => [value === "full" ? t("Whoever publishes without an account can edit, share and delete the artifact from the same browser or with its edit token.")
    : t("Whoever published without an account can only open the artifact, also one that exists already. To do more they sign in and take it over.")],
  defaultVisibility: () => [t("Counts for new artifacts, unless RESLOPE_DEFAULT_AUDIENCE, the workspace or the person says otherwise. Existing artifacts keep their access.")],
  defaultViewerAccess: ({ value }) => [value === "edit" ? t("Signed-in people, except guests, can edit what they can open through its main link. This includes existing artifacts, unless the artifact or its workspace says otherwise.")
    : t("People who can open an artifact only through its main link can no longer edit it. This includes existing artifacts, unless the artifact or its workspace says otherwise.")],
  defaultComments: () => [t("Counts for new artifacts, unless the workspace or the person says otherwise. Existing artifacts stay as they are.")],
  anonSiteTtlDays: ({ value }) => value === 0 ? [t("Artifacts without an owner are no longer deleted because of their age.")] : [
    t("Deletes artifacts that were published without an account, that nobody took over and nobody changed for {n} days, also those that exist today. It happens about once an hour, or with: reslope admin maintenance run expire-anonymous.", { n: value }),
    t("\"admin artifacts undelete\" brings one back until the server starts to remove its files."),
  ],
  notificationRetentionDays: ({ value }) => [
    t("Notifications older than {n} days disappear from everybody's inbox at once, and are removed for good about once an hour. Comments stay.", { n: value }),
    t("A higher number does not bring back what was removed."),
  ],
  auditRetentionDays: ({ value }) => [
    value === 0 ? t("Nothing is removed from the logs any more.")
      : t("Removes entries older than {n} days for good, from the log of the administrators, of the artifacts and of the permissions. It happens about once an hour, or with: reslope admin maintenance run prune-audit.", { n: value }),
    t("A higher number, or 0, does not bring back what was removed."),
  ],
  quotaSitesPerUser: quota, quotaBytesPerUser: quota, quotaSitesPerAnon: quota, quotaBytesPerAnon: quota,
  oauthClientHosts: now => items(now.value).length ? [
    t("Only apps whose web address and return address are on these hosts, or below them, can be connected. Programs on a person's own computer, such as editors, cannot be connected any more, except the Reslope app. \"reslope login\" still works."),
    t("Apps that are connected already: one that identifies itself by a web address elsewhere stops within an hour. One that registered itself stays connected until its sign-in ends, at most 90 days, or the person disconnects it."),
  ] : [t("Apps from every host can be connected, and programs on a person's own computer. The person still has to agree.")],
  oauthDcr: ({ value }) => [value === "on" ? t("Programs without a public description of themselves, such as many editors and command lines, can register and be connected. The person still has to agree.")
    : t("Programs that need to register themselves first, such as many editors and command lines, cannot be connected for the first time any more. Those that have registered stay connected and can connect again.")],
  oauthAppSchemes: (now, before) => [
    ...added(before, now).length ? [t("Programs that return to the new schemes can be connected. Such an address opens whatever program handles it on the person's computer.")] : [],
    ...added(now, before).length ? [t("Programs that return to a scheme that is gone cannot be connected any more. Of those that are connected, one that registered itself stays until its sign-in ends, at most 90 days; one that identifies itself by a web address stops within about a day.")] : [],
  ],
};
/** Who may sign in depends on these three together. */
export const signIn = ["signInPolicy", "signInDomains", "signInEmails"];
function signInMeaning(before: AdminSetting[], after: AdminSetting[]) {
  const [was, now] = [before, after].map(rows => signIn.map(key => rows.find(row => row.key === key)));
  const [policy, ...lists] = now;
  if (!policy || !now.some((row, i) => row && was[i] && !sameValue(row, was[i]))) return [];
  const stricter = was[0]?.value !== policy.value, listed = lists.flatMap(row => row ? items(row.value) : []);
  if (policy.value !== "restricted") return stricter ? [
    t("Everybody whom the identity provider lets in can sign in. If the server has company domains (RESLOPE_ALLOWED_EMAIL_DOMAINS), others need a verified address and come in as guests. If it has none, everybody is a full member."),
    t("Sign-ins, personal tokens and connected apps that signInPolicy had stopped work again, unless they ended meanwhile."),
  ] : [t("signInDomains and signInEmails count only while signInPolicy is restricted, so nobody's access changes now.")];
  return [
    t("Only accounts with a verified address can sign in that is in a company domain (RESLOPE_ALLOWED_EMAIL_DOMAINS), in signInDomains or one of their subdomains, or in signInEmails. Everybody else is refused."),
    ...listed.length ? [t("People on the two lists come in as guests if the server has company domains, and as full members if it has none.")] : [],
    ...stricter || lists.some((row, i) => row && was[i + 1] && added(row, was[i + 1]!).length) ? [t("This also counts for people who are signed in: their browsers, personal tokens and connected apps are refused within about half a minute. Nothing is deleted, so they work again if you let the person in again before they end.")] : [],
    ...listed.length ? [] : [t("Both lists are empty, so only the company domains are left. If the server has none, this locks out everybody, also the administrators in the browser. Only the operator token still works.")],
  ];
}
/** One line for each new value, then what it does. */
function consequences(all: AdminSetting[], changes: { before: AdminSetting; after: AdminSetting }[]) {
  const lines = changes.flatMap(({ before, after }) => {
    const { key, env } = after, saved = after.source === "console", same = sameValue(before, after);
    const source = saved ? "" : " " + t("({origin})", { origin: origin(after) });
    if (same) return [key + ": " + t("stays {value}", { value: text(after.value) }) + ". " + (saved ? t("It is saved on the server now, so {env} no longer decides.", { env }) : t("{env} or its default decides again.", { env }))];
    const list = after.kind === "list" && [["added", added(before, after)], ["removed", added(after, before)]].filter(([, rows]) => rows.length).map(([word, rows]) => t(word + " {items}", { items: (rows as string[]).join(", ") })).join("; ");
    return [key + ": " + (list ? list + (after.value === "" ? "; " + t("the list is empty now") : "") : text(before.value) + " → " + text(after.value)) + source,
      ...(Object.hasOwn(meanings, key) ? meanings[key](after, before) : []).map(line => "  " + line)];
  });
  return [...lines, ...signInMeaning(all, all.map(row => changes.find(({ after }) => after.key === row.key)?.after ?? row))];
}

export function administerConfig(admin: Command, session: Session, { asAdmin, save, reports }: AdminTools) {
  const { emit, io, confirmation } = session;
  const summary = (rows: AdminSetting[]) => oneLine(rows.map(row => `${row.key} = ${text(row.value)} (${origin(row)})`).join("; "));
  const { changed: report, unchanged } = reports<AdminSetting[]>("settings", { view: rows => rows.map(settingView), line: summary, name: rows => oneLine(rows.map(row => row.key).join(", ")) });
  const config = admin.command("config").description(t("Read and change the live settings of the server"));

  config.command("get").description(t("Show settings with their value, where it comes from, the environment variable, the allowed values and the last change"))
    .argument("[keys...]", t("only these settings (default: all)"))
    .addHelpText("after", t("A value saved on the server counts before the environment variable. \"admin config unset\" removes it."))
    .action((keys: string[]) => asAdmin(async c => {
      const all = await readSettings(c), rows = keys.length ? pick(all, new Set(keys)) : all;
      emit({ settings: rows.map(settingView) }, () => rows.forEach(row => io.out(settingLine(row))));
    }));

  /** All values go in one request, and the server saves all of them or none. */
  async function change(values: Values, { dryRun, yes }: { dryRun?: true; yes?: true }) {
    const confirm = confirmation(yes ?? dryRun);
    await asAdmin(async c => {
      const all = await readSettings(c), keys = [...values.keys()], before = pick(all, keys);
      const after = before.map(row => planned(row, values.get(row.key)!));
      const asAsked = (rows: AdminSetting[]) => rows.every((row, i) => settled(row, after[i]));
      if (asAsked(before)) return unchanged(before);
      const changes = before.map((row, i) => ({ before: row, after: after[i] })).filter(({ before, after }) => !settled(before, after));
      const title = t("Settings changed"), effects = consequences(all, changes);
      if (dryRun) return report({ title, before, after, effects, dryRun, more: { changedKeys: changes.map(({ after }) => after.key) },
        unchecked: changes.some(({ after }) => after.source === "console" && after.kind !== "enum") ? t("The server refuses a number that is too high or too low, and an entry of a list that is not valid.") : undefined });
      await confirm([t("Change the settings of this server for everybody?"), ...effects]);
      if (!yes) {
        const now = await readSettings(c);
        if (asAsked(pick(now, keys))) return unchanged(pick(now, keys));
        // What the question said about signing in depends on all three settings.
        const watched = new Set([...keys, ...keys.some(key => signIn.includes(key)) ? signIn : []]);
        const moved = now.filter(row => watched.has(row.key) && !all.some(old => old.key === row.key && old.source === row.source && old.envValue === row.envValue && sameValue(old, row)));
        if (moved.length) throw new CliError(t("Nothing was changed. These settings are not as you saw them any more: {settings}", { settings: summary(moved) }), EXIT.changed);
      }
      // Nothing at all would return the setting to the environment, so a comma stands for the empty list.
      const wire = ({ source, value }: AdminSetting) => source === "environment" ? null : value === "" ? "," : value;
      const { settings, changed } = await save(() => c.saveAdminSettings(Object.fromEntries(after.map(row => [row.key, wire(row)]))), { need: ["settings", "changed"] });
      const now = pick(settings, keys);
      if (!asAsked(now)) throw new CliError(t("The change was saved, but the settings are not as you asked. Somebody else may have changed them again: {settings}", { settings: summary(now) }), EXIT.changed);
      if (!changed.length) return unchanged(now);
      report({ title, before, after: now, effects, more: { changedKeys: changed } });
    });
  }
  /** Before anything is read: a key only once. */
  function once(keys: string[]) {
    const twice = keys.find((key, i) => keys.indexOf(key) !== i);
    if (twice !== undefined) usage(t("{key} is there twice. Name each setting once", { key: twice }));
  }

  const dry = t("show the old and new values and what they do, and send no change"), sure = t("do it without asking");
  const asks = t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. All settings are saved together or none.");
  config.command("set").description(t("Save settings on the server. They count before the environment, for everybody and at once"))
    .argument("<values...>", t("KEY=VALUE; a list has commas between its entries and replaces the old list"))
    .option("--dry-run", dry).option("--yes", sure)
    .addHelpText("after", asks + " " + t("\"admin config get\" shows the names and the allowed values. KEY=, saves an empty list."))
    .action((words: string[], flags: { dryRun?: true; yes?: true }) => {
      const pairs = words.map(word => {
        const at = word.indexOf("="), key = word.slice(0, at).trim(), value = word.slice(at + 1);
        if (at < 0 || !key) usage(t("{word} is not KEY=VALUE", { word }));
        if (!value.trim()) usage(t("{key} has no value. To use the environment again: reslope admin config unset {key}. To save an empty list: {key}=,", { key }));
        return [key, value] as const;
      });
      once(pairs.map(([key]) => key));
      return change(new Map(pairs), flags);
    });
  config.command("unset").description(t("Remove saved values, so that the environment variable or its default decides again"))
    .argument("<keys...>", t("names of the settings"))
    .option("--dry-run", dry).option("--yes", sure).addHelpText("after", asks)
    .action((keys: string[], flags: { dryRun?: true; yes?: true }) => {
      once(keys);
      return change(new Map(keys.map(key => [key, null])), flags);
    });
}
