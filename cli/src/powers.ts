/**
 * `reslope login --allow`: a second token for the same connection, with powers that a person approves in the browser and
 * that end after 30 days. The everyday sign-in never carries them.
 */
import { hostname } from "node:os";
import { InvalidArgumentError } from "commander";
import { keepPowers, type Forgotten, type Selection } from "./accounts.js";
import type { Session } from "./cli.js";
import { NOT_ADMITTED, type DeviceApproval, type DeviceStart, type Me, type ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { approval, interruptible, tokensPage, type Ask } from "./login.js";
import { answer, CliError, describe, EXIT } from "./outcome.js";

const POWERS = {
  "admin": "the server, if you administer it: every command of reslope admin and reslope workspace. It includes downloading anybody's artifact and changing who can open it, for a reason that is recorded",
  "workspaces": "the workspaces you administer: reslope workspace show, artifacts, rename, defaults and members, and managing workspace templates",
  "sign-ins": "your own tokens and connected apps: reslope tokens list, approve and revoke, apps, and connectors disconnect",
  "artifacts": "who can open the artifacts of others in the workspaces you administer: reslope admin artifacts access, for a reason that is recorded. If you administer the server, it reaches every artifact on it and also lets you list the versions of each one and download it, with reslope admin artifacts versions and export, and admin includes it",
  "connectors": "the Live connectors of your own artifacts: reslope connectors set-key, approve and connect. They let an artifact fetch data from other services with your access",
};
export type Power = keyof typeof POWERS;
/** What a command needs. `download` takes the scope `artifacts` too, but only an administrator of the server can use it, so `admin` is the word to ask with. */
export type Need = Power | "download";
export const wordFor = (need: Need): Power => need === "download" ? "admin" : need;
const names = Object.keys(POWERS) as Power[];
export const powerList = () => names.map(name => `${name} (${t(POWERS[name])})`).join("; ");

/** The one place that says what a power includes: `admin` opens what `workspaces` does, but nobody's `sign-ins`. One approved without `artifacts` does not download. */
export const covers = (scopes: string[], need: Need) => scopes.includes(need === "download" ? "artifacts" : need) || need === "workspaces" && scopes.includes("admin");
/** The one place that says which commands use extra powers: a command or its group, and the power that it needs. */
const USES: Record<string, Need> = { "admin": "admin", "admin artifacts export": "download", "admin artifacts versions": "download", "admin artifacts access": "artifacts", "workspace": "workspaces", "workspace list": "admin",
  "workspace create": "admin", "workspace disable": "admin", "workspace enable": "admin",
  "tokens list": "sign-ins", "tokens approve": "sign-ins", "tokens revoke": "sign-ins", "apps": "sign-ins", "connectors disconnect": "sign-ins",
  "connectors set-key": "connectors", "connectors approve": "connectors", "connectors connect": "connectors" };
/** The power that a command uses, named by its words. The nearest group counts. */
export const powerFor = (command: string): Need | undefined => USES[command] ?? (command.includes(" ") ? powerFor(command.slice(0, command.lastIndexOf(" "))) : undefined);
/** Personal saves use the ordinary sign-in. Workspace management needs an explicit choice. */
export const powerWhen = (command: string) => /^templates (source|save|update|delete)$/.test(command)
  ? { option: "--scope", value: "workspace", power: "workspaces" as const } : undefined;
/** The token for a command, named by its words. */
export function empower(command: string, selection?: Selection, scope?: string): Selection | undefined {
  const { powers } = selection ?? {}, condition = powerWhen(command);
  const need = condition && scope === condition.value ? condition.power : powerFor(command);
  return powers && need && covers(powers.scopes, need) ? { ...selection!, token: powers.token, everyday: selection!.token, empowered: true } : selection;
}

export function parsePowers(value: string, previous: Power[] = []): Power[] {
  const words = value.split(",").map(word => word.trim()), known = words.filter((word): word is Power => names.includes(word as Power));
  if (known.length < words.length) throw new InvalidArgumentError(t("choose from: {list}", { list: powerList() }));
  return [...new Set([...previous, ...known])];
}

export const until = (ms: number) => new Date(ms).toISOString();
export const powersLine = ({ scopes, expiresAt }: { scopes: string[]; expiresAt: number }) => t("extra powers: {scopes}, until {date}", { scopes: scopes.join(", "), date: until(expiresAt) });

/** The server refuses a longer name, and one with invisible characters. */
export const programName = (host: string) => [...("reslope on " + host).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")].slice(0, 60).join("").trim();

/** Ends tokens on their server that are forgotten here. False if one may still work there. */
async function endTokens({ make, io }: Session, tokens: Forgotten[]) {
  let ended = true;
  for (const { baseUrl, token, expiresAt } of tokens) if (!await make(baseUrl, token).endToken()) {
    ended = false;
    io.err(t(expiresAt ? "The token with extra powers is forgotten here, but {base} did not end it. It still works there until {date}. End it in the browser: {page}"
      : "The token is forgotten here, but {base} did not end it. It still works there until you end it in the browser: {page}", { base: baseUrl, date: until(expiresAt ?? 0), page: tokensPage(baseUrl) }));
  }
  return ended;
}
/** Runs a change that forgets tokens, and ends each of them on its server, also when the change fails after that. */
export async function ending<T>(session: Session, work: (gone: Forgotten[]) => Promise<T>) {
  const gone: Forgotten[] = [];
  let result: T;
  try { result = await work(gone); }
  catch (error) { await endTokens(session, gone); throw error; }
  return { result, gone, endedOnServer: gone.length ? await endTokens(session, gone) : undefined };
}

/** Waits until `person` has approved, and hands the new token to `keep`. If anything fails from then on, the token is ended on the server. */
export const approved = <T>(session: Session, c: ReslopeClient, start: DeviceStart, person: NonNullable<Me["user"]>, keep: (reply: DeviceApproval, me: Me) => Promise<T>) =>
  interruptible(session, c.baseUrl, () => approve(session, c, start, person, keep));
async function approve<T>({ make, context, err }: Session, c: ReslopeClient, start: DeviceStart, person: NonNullable<Me["user"]>, keep: (reply: DeviceApproval, me: Me) => Promise<T>) {
  const reply = await approval(c, start, { onPoll: () => err(".") }), fresh = make(c.baseUrl, reply.token).setContext(context());
  try {
    const me = await fresh.me(), { user } = me;
    if (user?.id !== person.id) throw new CliError(t("Another account approved: {other}. This connection belongs to {account}.", { other: user?.email ?? user?.id ?? "?", account: person.email ?? person.id }), EXIT.failed, { code: "other_account" });
    return await keep(reply, me);
  } catch (error) {
    const { message, code } = describe(error);
    throw new CliError(message + "\n" + (await fresh.endToken() ? t("Nothing was stored, and the new token was ended.")
      : t("Nothing was stored, but the new token could not be ended and still works on the server. End it in the browser: {page}", { page: tokensPage(c.baseUrl) })), EXIT.failed, { cause: error, code, denied: false, next: null });
  }
}

/** `ask` shows the link and opens the browser. */
export async function allowPowers(session: Session, words: Power[], ask: Ask) {
  const { make, context, base, chosen, login, emit, err, out, next } = session;
  const baseUrl = base(), { token, connection, powers: held } = chosen().selection!;
  const client = (token: string | null) => make(baseUrl, token).setContext(context());
  const signInFirst = (cause?: unknown) => new CliError(t("Extra powers are added to a sign-in, and there is no valid one for {base}. Sign in first: {login}", { base: baseUrl, login: login() }),
    EXIT.signIn, { cause, code: "sign_in_required", next: login(), denied: false });
  if (!token || !connection) throw signInFirst();
  const c = client(null);
  const features = await c.features();
  if (!features.includes("token-scopes"))
    throw new CliError(t("{base} cannot give extra powers: its version is too old. Until it is updated, only its operator token administers it from the command line.", { base: baseUrl }), EXIT.failed, { code: "not_supported" });
  const { user: person } = await client(token).me().catch(error => { const { status, code } = answer(error) ?? {}; throw status === 401 && code !== NOT_ADMITTED ? signInFirst(error) : error; });
  if (!person) throw signInFirst();

  // An older server refuses the whole request for a word that it does not know.
  const wanted = (name: Power) => words.includes(name) || !!held?.scopes.includes(name), server = wanted("admin") && features.includes("admin-download"), known = server || features.includes("workspace-admin-sharing");
  const refused = [...new Set<string>([...words, ...held?.scopes ?? []])].filter(name => name === "artifacts" ? !known : name === "connectors" ? !features.includes("connector-tokens") : !names.includes(name as Power)), end = refused.some(name => held?.scopes.includes(name)) ? next("logout --powers") : null;
  if (refused.length) throw new CliError([t("Nothing was asked for: {base} does not give the power {scopes} with this request. Its version is too old, or its rules do not allow it.", { base: baseUrl, scopes: refused.join(", ") }),
    ...end ? [t("You have it already, and the new token would be without it. To go on like that, end your powers first: {command}", { command: end })] : []].join("\n"), EXIT.failed, { code: "not_supported", next: end });
  const scopes = names.filter(name => wanted(name) || name === "artifacts" && server && words.includes("admin")), downloads = server && scopes.includes("artifacts");
  if (held) err(t("This connection has {line}. You are asked for {scopes} now, and the new token replaces the old one. To leave one out, end them first: {command}", { line: powersLine(held), scopes: scopes.join(", "), command: next("logout --powers") }));
  if (downloads) err(features.includes("admin-sharing") ? "This includes downloading anybody's artifact and changing who can open it, with reslope admin artifacts export and access. Each request is recorded with its reason, and the artifact's owner sees both."
    : "This includes downloading anybody's artifact with reslope admin artifacts export. Each download is recorded with its reason, and the artifact's owner sees both.");
  else if (scopes.includes("artifacts")) err(features.includes("admin-download") ? "This includes seeing and changing who can open the artifacts of others in the workspaces you administer, with reslope admin artifacts access. If you administer the server, it reaches every artifact on it and also lets you download each one, with reslope admin artifacts export. Each request is recorded with its reason, and the artifact's owner sees both."
    : "This includes seeing and changing who can open the artifacts of others in the workspaces you administer, with reslope admin artifacts access. If you administer the server, it reaches every artifact on it. Each request is recorded with its reason, and the artifact's owner sees both.");
  const start = await ask(c, { name: programName(hostname()), scopes });
  err("A person has to open the link and approve, as the same account. An agent cannot. If the account lacks the role for a power, the browser says so.");
  const { before, expiresAt } = await approved(session, c, start, person, async ({ token: fresh, scopes: got = [], expiresAt }) => {
    if (got.length !== scopes.length || scopes.some(name => !got.includes(name)) || !expiresAt)
      throw new CliError(t("The server did not give the powers that were asked for ({scopes}).", { scopes: scopes.join(", ") }), EXIT.failed, { code: "other_powers" });
    return { before: await keepPowers(connection.id, { baseUrl, token, userId: person.id }, { token: fresh, scopes, expiresAt }), expiresAt };
  });
  // Only now, so that a failure above leaves the old ones as they were.
  if (before) await endTokens(session, [before].map(old => ({ ...old, baseUrl })));
  if (process.env.RESLOPE_TOKEN) err("RESLOPE_TOKEN is set and goes first. Unset it to use the extra powers.");
  const powers = { scopes, expiresAt };
  emit({ signedIn: true, email: person.email ?? null, baseUrl, connection: connection.name, powers }, () =>
    out(oneLine(`${connection.name}  ${powersLine(powers)}`)));
}
