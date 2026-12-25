/**
 * `reslope login --allow`: a second token for the same connection, with powers that a person approves in the browser and
 * that end after 30 days. The everyday sign-in never carries them.
 */
import { hostname } from "node:os";
import { InvalidArgumentError } from "commander";
import { keepPowers, type Forgotten, type Selection } from "./accounts.js";
import type { Session } from "./cli.js";
import type { DeviceStart, ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { approval, tokensPage } from "./login.js";
import { answer, CliError, describe, EXIT } from "./outcome.js";

const POWERS = {
  "admin": "the server, if you administer it: every command of reslope admin and reslope workspace",
  "workspaces": "the workspaces you administer: reslope workspace show, rename, and members list, set and remove",
  "sign-ins": "your sign-ins, tokens and connected apps; no command uses it yet",
};
export type Power = keyof typeof POWERS;
const names = Object.keys(POWERS) as Power[];
export const powerList = () => names.map(name => `${name} (${t(POWERS[name])})`).join("; ");

/** The one place that says which commands use extra powers: a command or its group, and the powers of which it needs one. */
const USES: Record<string, Power[]> = { "admin": ["admin"], "workspace": ["workspaces", "admin"], "workspace list": ["admin"] };
/** The token for a command, named by its words. */
export function empower(command: string, selection?: Selection): Selection | undefined {
  const { powers } = selection ?? {}, uses = USES[command] ?? USES[command.split(" ")[0]];
  return powers && uses?.some(name => powers.scopes.includes(name)) ? { ...selection!, token: powers.token, empowered: true } : selection;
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

/** `ask` shows the link and opens the browser. */
export async function allowPowers(session: Session, words: Power[], ask: (c: ReslopeClient, request: { name: string; scopes: string[] }) => Promise<DeviceStart>) {
  const { make, context, base, chosen, login, emit, err, out } = session;
  const baseUrl = base(), { token, connection, powers: held } = chosen().selection!;
  const client = (token: string | null) => make(baseUrl, token).setContext(context());
  const signInFirst = (cause?: unknown) => new CliError(t("Extra powers are added to a sign-in, and there is no valid one for {base}. Sign in first: {login}", { base: baseUrl, login: login() }),
    EXIT.signIn, { cause, code: "sign_in_required", next: login(), denied: false });
  if (!token || !connection) throw signInFirst();
  const c = client(null);
  if (!(await c.features()).includes("token-scopes"))
    throw new CliError(t("{base} cannot give extra powers: its version is too old. Until it is updated, only its operator token administers it from the command line.", { base: baseUrl }), EXIT.failed, { code: "not_supported" });
  const { user: person } = await client(token).me().catch(error => { throw answer(error)?.status === 401 ? signInFirst(error) : error; });
  if (!person) throw signInFirst();

  const scopes = names.filter(name => words.includes(name) || held?.scopes.includes(name));
  if (held) err(t("This connection has {line}. You are asked for {scopes} now, and the new token replaces the old one.", { line: powersLine(held), scopes: scopes.join(", ") }));
  const start = await ask(c, { name: programName(hostname()), scopes });
  err("A person has to open the link and approve, as the same account. An agent cannot. If the account lacks the role for a power, the browser says so.");
  const reply = await approval(c, start, { onPoll: () => err(".") });

  const fresh = client(reply.token), expiresAt = reply.expiresAt ?? 0;
  let before;
  try {
    const got = reply.scopes ?? [];
    if (got.length !== scopes.length || scopes.some(name => !got.includes(name)) || !expiresAt)
      throw new CliError(t("The server did not give the powers that were asked for ({scopes}).", { scopes: scopes.join(", ") }), EXIT.failed, { code: "other_powers" });
    const { user } = await fresh.me();
    if (user?.id !== person.id) throw new CliError(t("Another account approved: {other}. This connection belongs to {account}.", { other: user?.email ?? user?.id ?? "?", account: person.email ?? person.id }), EXIT.failed, { code: "other_account" });
    before = await keepPowers(connection.id, { baseUrl, token, userId: person.id }, { token: reply.token, scopes, expiresAt });
  } catch (error) {
    const { message, code } = describe(error);
    throw new CliError(message + "\n" + (await fresh.endToken() ? t("Nothing was stored, and the new token was ended.")
      : t("Nothing was stored, but the new token could not be ended and still works on the server. End it in the browser: {page}", { page: tokensPage(baseUrl) })), EXIT.failed, { cause: error, code, denied: false, next: null });
  }
  // Only now, so that a failure above leaves the old ones as they were.
  if (before) await endTokens(session, [before].map(old => ({ ...old, baseUrl })));
  if (process.env.RESLOPE_TOKEN) err("RESLOPE_TOKEN is set and goes first. Unset it to use the extra powers.");
  const powers = { scopes, expiresAt };
  emit({ signedIn: true, email: person.email ?? null, baseUrl, connection: connection.name, powers }, () =>
    out(oneLine(`${connection.name}  ${powersLine(powers)}`)));
}
