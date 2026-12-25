/** `reslope admin config`: read the live settings of the server, save them, and return them to the environment. */
import type { Command } from "commander";
import { when, type AdminTools } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { AdminSetting, ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT, usage } from "./outcome.js";

/** What to save. Null returns a setting to the environment. */
export type Values = ReadonlyMap<string, string | null>;

/** The server separates the entries with commas only. An entry of the environment can have a space in it, and then matches nobody. */
const items = (value: string | number) => [...new Set(String(value).toLowerCase().split(",").map(item => item.trim()).filter(Boolean))];
const added = (from: AdminSetting, to: AdminSetting) => items(to.value).filter(item => !items(from.value).includes(item));
/** The order of a list has no meaning. */
const sameValue = (a: AdminSetting, b: AdminSetting) => a.kind === "list" ? !added(a, b).length && !added(b, a).length : a.value === b.value;
/** A saved value that the server cannot use has a time, but the environment counts. */
export const invalid = (row: AdminSetting) => row.source === "environment" && row.updatedAt !== null;
/** Whether a setting already is as asked. */
const settled = (row: AdminSetting, want: AdminSetting) => row.source === want.source && sameValue(row, want) && !invalid(row);
/** JSON would change a higher number, or turn it into null, which means "use the environment". */
function checkNumber(key: string, value: string) {
  if (/^\d+$/.test(value) && !Number.isSafeInteger(Number(value))) usage(t("{key}: this number is too high", { key }));
}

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
      checkNumber(row.key, value);
      return { ...saved, value: Number(value) };
    default: return { ...saved, value: items(value.replace(/\s+/g, ",")).join(",") };
  }
}

/** When old things go. In the help of maintenance too. */
export const cleaning = "The server cleans up when people use it, at most about once an hour and in portions, so on a quiet server it can take longer.";
/**
 * What a new value does, from the code that reads it. Only what is always true and matters before a yes: who gets or loses access, and what
 * is gone for good. A setting without a text still works; test/cli-coverage.test.ts asks for one.
 */
type Meaning = (now: AdminSetting, before: AdminSetting, after: (key: string) => string | number) => string[];
const quota: Meaning = ({ value }) => [value === 0 ? t("0 means no limit.") : t("Nothing is deleted. Whoever is over the limit cannot publish more until they are below it.")];
export const meanings: Record<string, Meaning> = {
  createPolicy: ({ value }) => [
    value === "open" ? t("Everybody who can reach the server can create artifacts, also without an account.")
      : value === "login" ? t("Only people who are signed in and the operator token can create artifacts. Publishing without an account stops.")
      : t("Only the operator token can create artifacts. People who are signed in, their tokens and their apps no longer can."),
    t("Existing artifacts stay, and whoever may edit one can still save new versions."),
  ],
  anonymousSites: ({ value }) => [value === "full" ? t("Whoever publishes without an account can edit, share and delete the artifact from the same browser or with its edit token.")
    : t("Whoever published without an account can only open the artifact, also one that exists already. To do more they sign in and take it over.")],
  defaultVisibility: ({ value }) => [
    t("Counts for new artifacts whose author chooses no access. Without an account it always counts; with one, RESLOPE_DEFAULT_AUDIENCE, the workspace or the person may say otherwise."),
    ...value === "public" ? [t("Public means that everybody who can reach the server can find and open them.")] : [],
  ],
  defaultViewerAccess: ({ value }) => [
    value === "edit" ? t("Signed-in people, except guests, can edit what they can open through its main link.") : t("People who can open an artifact only through its main link can no longer edit it."),
    t("This includes existing artifacts, unless the artifact or its workspace says otherwise. It does not count for artifacts without an owner."),
  ],
  defaultComments: () => [t("Counts for new artifacts of people with an account, unless the workspace or the person says otherwise. It does not count for artifacts published without an account.")],
  anonSiteTtlDays: ({ value }) => value === 0 ? [t("Artifacts without an owner are no longer deleted because of their age.")] : [
    t("Deletes artifacts that were published without an account, that nobody took over and nobody changed for {n} days, also those that exist today.", { n: value }),
    t("\"admin artifacts undelete\" brings one back until the server starts to remove its files."), t(cleaning),
  ],
  notificationRetentionDays: ({ value }) => [t("Removes notifications older than {n} days for good. A higher number does not bring them back.", { n: value }), t(cleaning)],
  auditRetentionDays: ({ value }) => value === 0 ? [t("Nothing more is removed from the logs. What was removed does not come back.")] : [
    t("Removes entries older than {n} days for good, from the logs of the administrators, of the artifacts and of the permissions. A higher number does not bring them back.", { n: value }), t(cleaning),
  ],
  quotaSitesPerUser: quota, quotaBytesPerUser: quota, quotaSitesPerAnon: quota, quotaBytesPerAnon: quota,
  oauthClientHosts: ({ value }) => value !== "" ? [
    t("Only apps with an https address on these hosts, or below them, can be connected, and the Reslope app. Programs on a person's own computer cannot, and oauthAppSchemes does not count."),
    t("Apps that are connected already may stay so for a while."),
  ] : [t("Apps from every host can be connected, and programs on a person's own computer. The person still has to agree.")],
  oauthDcr: ({ value }) => [value === "on" ? t("Apps that have to register themselves first can do so. The person still has to agree before one is connected.")
    : t("Apps that have to register themselves first cannot be connected for the first time any more. Those that have registered are not removed.")],
  oauthAppSchemes: (now, before, after) => after("oauthClientHosts") !== "" ? [t("This list does not count while oauthClientHosts has entries.")] : [
    t("These schemes are additional: some editors and apps work without being listed."),
    ...added(before, now).length ? [t("Programs that return to an added scheme can be connected, if the person agrees. Such an address opens whatever program handles it on the person's computer.")] : [],
    ...added(now, before).length ? [t("Programs that need a removed scheme cannot be connected any more. Those that are connected already may stay so for a while.")] : [],
  ],
};
/** While one of these has an invalid value, the server removes nothing. */
const paused = ["auditRetentionDays", "notificationRetentionDays"];
/** Who may sign in depends on these three together. */
export const signIn = ["signInPolicy", "signInDomains", "signInEmails"];
/** What the question says about one of these depends on the others too. */
const together = [signIn, ["oauthClientHosts", "oauthAppSchemes"]];

interface Change { before: AdminSetting; after: AdminSetting }
function signInMeaning(changes: Change[], after: (key: string) => string | number) {
  const touched = changes.filter(({ after }) => signIn.includes(after.key)), moved = touched.filter(({ before, after }) => invalid(before) || !sameValue(before, after));
  if (!touched.length) return [];
  if (after("signInPolicy") !== "restricted") return moved.some(({ after }) => after.key === "signInPolicy") ? [
    t("Everybody whom the identity provider lets in can sign in. If the server has company domains (RESLOPE_ALLOWED_EMAIL_DOMAINS), others need a verified address and come in as guests. If it has none, everybody is a full member."),
  ] : moved.length ? [t("signInDomains and signInEmails count only while signInPolicy is restricted, so nobody's access changes now.")] : [];
  const listed = [...items(after("signInDomains")), ...items(after("signInEmails"))], usable = listed.filter(item => !/\s/.test(item));
  return [
    ...moved.length ? [
      t("Only accounts with a verified address can sign in that is in a company domain (RESLOPE_ALLOWED_EMAIL_DOMAINS), in signInDomains or below one of them, or in signInEmails."),
      t("Everybody else is shut out: also people who are signed in can no longer open or change artifacts as themselves. Their sign-ins and app grants are not removed."),
      ...usable.length ? [t("People on the two lists come in as guests if the server has company domains, and as full members if it has none.")] : [],
    ] : [],
    ...usable.length < listed.length ? [t("An entry with a space in it matches nobody.")] : [],
    ...usable.length ? [] : [t("Nobody is on the two lists, so only the company domains are left. If the server has none, this locks out everybody, also the administrators in the browser. Only the operator token still works.")],
  ];
}
/** One line for each new value, then what it does. */
function consequences(all: AdminSetting[], changes: Change[]) {
  const value = (key: string) => (changes.find(({ after }) => after.key === key)?.after ?? all.find(row => row.key === key))?.value ?? "";
  const lines = changes.flatMap(({ before, after }) => {
    const { key, env } = after, saved = after.source === "console", now = text(after.value), source = " " + t("({origin})", { origin: origin(after) });
    const does = (Object.hasOwn(meanings, key) ? meanings[key](after, before, value) : []).map(line => "  " + line);
    if (invalid(before)) return [key + ": " + t("the saved value is not valid and goes. From now on: {value}", { value: now }) + source,
      ...paused.includes(key) && after.value !== 0 ? ["  " + t("Nothing was removed while the invalid value was there. Now it starts again.")] : [], ...does];
    if (sameValue(before, after)) return [key + ": " + t("stays {value}", { value: now }) + ". " + (saved ? t("It is saved on the server now, so {env} no longer decides.", { env }) : t("{env} or its default decides again.", { env }))];
    const list = after.kind === "list" && [["added", added(before, after)], ["removed", added(after, before)]].filter(([, rows]) => rows.length).map(([word, rows]) => t(word + " {items}", { items: (rows as string[]).join(", ") })).join("; ");
    return [key + ": " + (list ? list + (after.value === "" ? "; " + t("the list is empty now") : "") : text(before.value) + " → " + now) + (saved ? "" : source), ...does];
  });
  return [...lines, ...signInMeaning(changes, value)];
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
        const watched = new Set([...keys, ...together.filter(group => group.some(key => keys.includes(key))).flat()]);
        const moved = now.filter(row => watched.has(row.key) && !all.some(old => old.key === row.key && old.source === row.source && old.envValue === row.envValue && invalid(old) === invalid(row) && sameValue(old, row)));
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
  config.command("set").description(t("Save settings on the server. They count before the environment, for everybody"))
    .argument("<values...>", t("KEY=VALUE; a list has commas between its entries and replaces the old list"))
    .option("--dry-run", dry).option("--yes", sure)
    .addHelpText("after", asks + " " + t("\"admin config get\" shows the names and the allowed values. KEY=, saves an empty list."))
    .action((words: string[], flags: { dryRun?: true; yes?: true }) => {
      const pairs = words.map(word => {
        const at = word.indexOf("="), key = word.slice(0, at).trim(), value = word.slice(at + 1);
        if (at < 0 || !key) usage(t("{word} is not KEY=VALUE", { word }));
        if (!value.trim()) usage(t("{key} has no value. To use the environment again: reslope admin config unset {key}. To save an empty list: {key}=,", { key }));
        checkNumber(key, value.trim());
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
