/**
 * The connections this machine holds, one account on one server each. `connections.json` lists them and
 * `credentials/<id>` holds each token.
 *
 * Earlier versions keep their token in `tokens/<host>` and the server in `config.json`. The first run without a
 * list takes those over. From then on the list is the only truth for a server with a connection, and every change
 * writes the old files to match: for a host with listed connections, `tokens/<host>` holds the current
 * connection's token when the current one is on that host, and nothing otherwise.
 *
 * `credentials/<id>.powers` holds a second token of the same person, with extra powers (`login --allow`). No ID has
 * a dot, and earlier versions do not look for the file.
 *
 * `anonymous/<hash of the server>` holds the proof of what was published there without an account (`--anonymous`). It
 * belongs to no connection, so signing out leaves it.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { clearToken, configDir, hostKey, readStoredConfig, resolveBaseUrl, save, storedToken, writeStoredConfig, writeToken } from "./config.js";
import { createConnections, type Account, type Connection, type SecretStore } from "./connections/index.js";
import { server } from "./connections/server.js";
import { decode } from "./connections/storage.js";
import { oneLine, t } from "./i18n.js";

export class AccountError extends Error { override name = "AccountError"; }

export interface Selection {
  baseUrl: string;
  token: string | null;
  /** The listed connection the call acts as. Absent with RESLOPE_TOKEN and for a server that is not listed. */
  connection?: { id: string; name: string; current: boolean };
  /** What the connection may do beyond `token`. Only the command groups that need it use its token. */
  powers?: Powers | null;
  /** `token` is the one with the extra powers, and `everyday` the one it stands in for. */
  empowered?: true;
  everyday?: string | null;
}
export interface Powers { token: string; scopes: string[]; expiresAt: number }
/** A token that is forgotten here and has to be ended on its server. */
export interface Forgotten { baseUrl: string; token: string; expiresAt?: number }

const listFile = () => join(configDir(), "connections.json");
const secretFile = (id: string) => join(configDir(), "credentials", id);
const powersFile = (id: string) => secretFile(id) + ".powers";

function read(path: string) {
  try { return readFileSync(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

const secrets: SecretStore = {
  async read(id) { const raw = read(secretFile(id)); return raw ? JSON.parse(raw) : null; },
  async write(id, secret) { save(secretFile(id), JSON.stringify(secret)); },
  async remove(id) { rmSync(secretFile(id), { force: true }); },
};
/** The shared code leaves out what is damaged, up to the whole list, and the next sign-in would save it like that. */
function intact(raw: string | null) {
  if (raw !== null && decode(raw).connections.length !== JSON.parse(raw)?.connections?.length) throw new Error("Damaged list");
  return raw;
}
const book = () => createConnections({
  secrets, store: { read: async () => intact(read(listFile())), async write(json) { save(listFile(), json); } },
});

/** Two agents can run the command line at once, and the list is rewritten as a whole. */
async function locked<T>(work: () => Promise<T>) {
  const path = join(configDir(), "connections.lock");
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  for (const until = Date.now() + 15_000;;) {
    try { mkdirSync(path); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || Date.now() > until) throw error;
      // Left behind by a process that was killed.
      try { if (Date.now() - statSync(path).mtimeMs > 10_000) rmdirSync(path); } catch { /* Released meanwhile. */ }
      await delay(25);
    }
  }
  try { return await work(); }
  finally { rmdirSync(path); }
}

function normalize(url: string) {
  try { return server(url, true).baseUrl; }
  catch { return undefined; }
}
export const sameAddress = (a: string, b: string) => (normalize(a) ?? a) === (normalize(b) ?? b);

const tokenOf = async (row: Connection) => (await book().readTokens(row.id).catch(() => null))?.accessToken ?? null;
/** What the file holds for this server, to end or replace it. The clock of this machine does not count here: it can be wrong. */
function storedPowers({ id, baseUrl }: Connection): Powers & { userId?: string } | null {
  try {
    const stored = JSON.parse(read(powersFile(id)) ?? "{}");
    return stored.baseUrl === baseUrl && typeof stored.token === "string" ? stored : null;
  } catch { return null; }
}
/** The powers to use. Null also when they have ended, or are not known to belong to the person of this connection. */
function powersOf(row: Connection): Powers | null {
  const { token, scopes, expiresAt, userId } = storedPowers(row) ?? {};
  return token && Array.isArray(scopes) && expiresAt! > Date.now() && userId && userId === row.account.subject ? { token, scopes, expiresAt: expiresAt! } : null;
}
const nameOf = (row: Connection, rows: Connection[]) => rows.filter(other => other.label === row.label).length > 1 ? row.id : row.label;
/** No list leaves a call working from the old files. One that cannot be read stops it: only the list says which address a token is for. */
const listed = () => book().list().catch(() => {
  throw new AccountError(t("The list of connections cannot be read, so no sign-in was used and nothing was sent: {file}. If a newer reslope wrote it, update this one. If it is damaged, move it away and run reslope login.", { file: listFile() }));
});

function ambiguous(what: string, found: Connection[], rows: Connection[]): never {
  throw new AccountError([
    t("{what} matches several connections. Choose one with --account <name>:", { what }),
    ...found.map(row => oneLine(`  ${nameOf(row, rows)}  ${row.account.email ?? t("(unknown account)")}  ${row.baseUrl}`)),
  ].join("\n"));
}

/** A name, or an account, server address or host that only one connection has. */
async function find(reference: string) {
  const rows = await listed();
  let found = rows.filter(row => row.label === reference || row.id === reference);
  const address = normalize(reference);
  if (!found.length) found = rows.filter(row =>
    row.account.email === reference || row.baseUrl === address || new URL(row.baseUrl).host === reference);
  if (found.length > 1) ambiguous(reference, found, rows);
  if (!found.length) throw new AccountError(t("No connection named {name}. List them with reslope accounts.", { name: reference }));
  return found[0];
}

async function byName(account: string, base?: string) {
  if (base !== undefined) throw new AccountError(t("Use --account or --base, not both"));
  return find(account);
}

const onServer = async (url: string) => {
  const address = normalize(url);
  return (await listed()).filter(row => row.baseUrl === address);
};
const onHost = async (url: string) => (await listed()).some(row => hostKey(row.baseUrl) === hostKey(url));

/** The server a call goes to when it names none: the current connection's. */
async function serverFor(base?: string) {
  const current = base || process.env.RESLOPE_URL ? null : await book().current().catch(() => null);
  return current?.baseUrl ?? resolveBaseUrl(base);
}

async function chosen(row: Connection): Promise<Selection> {
  const rows = await book().list(), current = await book().current(), token = await tokenOf(row);
  return { baseUrl: row.baseUrl, token, powers: token ? powersOf(row) : null, connection: { id: row.id, name: nameOf(row, rows), current: row.id === current?.id } };
}

export interface Request {
  account?: string;
  base?: string;
  /** The server a linked folder belongs to. */
  folder?: string;
  /** Ignore RESLOPE_TOKEN, to act on what is stored. */
  stored?: boolean;
  /** Use no account at all, whoever is signed in. */
  anonymous?: boolean;
}

/** Which server and token one call uses. Nothing is returned when no server is configured. */
export async function select({ account, base, folder, stored, anonymous }: Request): Promise<Selection | undefined> {
  if (anonymous) {
    const baseUrl = folder && !base && !process.env.RESLOPE_URL && storedProof(folder) ? folder : await serverFor(base);
    return baseUrl ? { baseUrl, token: null } : undefined;
  }
  const override = stored ? undefined : process.env.RESLOPE_TOKEN;
  if (account !== undefined) {
    const row = await byName(account, base);
    if (override) throw new AccountError(t("--account uses that connection's own token. Unset RESLOPE_TOKEN to use it."));
    return chosen(row);
  }
  // RESLOPE_URL and RESLOPE_TOKEN keep a call on their server, whatever a folder says.
  const linked = folder && !base && !process.env.RESLOPE_URL && !override && (await onServer(folder)).length ? folder : undefined;
  const baseUrl = linked ?? await serverFor(base);
  if (!baseUrl) return;
  if (override) return { baseUrl, token: override };
  const rows = await onServer(baseUrl);
  // The old files serve only a host with no connection at all: another path or scheme on a listed one gets no token.
  if (!rows.length) return { baseUrl, token: await onHost(baseUrl) ? null : storedToken(baseUrl) };
  const current = await book().current();
  const row = rows.find(row => row.id === current?.id) ?? (rows.length > 1 ? ambiguous(baseUrl, rows, await book().list()) : rows[0]);
  return chosen(row);
}

/** Looks at the list first, so that nobody approves a sign-in that could not be stored. */
export async function loginServer(account?: string, base?: string) {
  await listed();
  return account === undefined ? serverFor(base) : (await byName(account, base)).baseUrl;
}

/**
 * The single `token` file of the first versions names no server. Creating the list settles it, and from then
 * on it is never read. Until then it goes to the first server that looks for it, as before.
 */
function settleSingleToken() {
  const { baseUrl } = readStoredConfig();
  if (baseUrl && URL.canParse(baseUrl)) storedToken(baseUrl); // Moves it under the saved server, if that has none.
  rmSync(join(configDir(), "token"), { force: true });
}

/**
 * Renews the connection of this account on this server, or adds one, and makes it current. Forgets extra powers of another or an unknown person,
 * and all of them for a sign-in that can only read.
 * `earlier` is the everyday token that a renewed connection had: it still works on the server.
 */
async function keep(baseUrl: string, token: string, user: Account, gone: Forgotten[] = [], onlyReads = false) {
  // A server sends null for what it does not know.
  const account = { subject: user.subject || undefined, email: user.email || undefined };
  const list = book(), rows = await list.list();
  if (!rows.length) settleSingleToken();
  // Without an id or an email to compare, nothing is replaced.
  const same = ({ subject, email }: Account) => subject && account.subject ? subject === account.subject
    : !!email && email === account.email;
  let row = rows.find(row => row.baseUrl === baseUrl && same(row.account));
  const earlier = row && await tokenOf(row);
  if (row) {
    await list.replaceTokens(row.id, { accessToken: token }, { ...account, email: account.email ?? row.account.email });
    if (onlyReads || !account.subject || storedPowers(row)?.userId !== account.subject) await forget(row.id, gone, true);
  } else {
    const { hostname } = new URL(baseUrl);
    const host = /^([\d.]+|\[.*\]|localhost)$/.test(hostname) ? hostname : hostname.split(".")[0];
    const user = account.email?.split("@")[0].replace(/[^\w.+-]/g, "");
    const stem = user ? user + "@" + host : host;
    let label = stem;
    for (let n = 2; rows.some(row => row.label === label); n++) label = stem + "-" + n;
    row = await list.add({ baseUrl, account, label, allowInsecureHttp: true }, { accessToken: token });
  }
  await list.setCurrent(row.id);
  return { connection: nameOf(row, await list.list()), earlier: earlier === token ? null : earlier ?? null };
}

/** Writes the old files to match the list. `before` holds the servers it had, so that a removed one is cleared too. */
async function mirror(before: string[]) {
  const rows = await book().list(), current = await book().current();
  const token = current && await tokenOf(current);
  for (const url of [...before, ...rows.map(row => row.baseUrl)])
    if (!token || hostKey(url) !== hostKey(current.baseUrl)) clearToken(url);
  if (token) writeToken(current.baseUrl, token);
  writeStoredConfig({ baseUrl: current?.baseUrl, email: current?.account.email });
}

/** Every change to the list goes through here. */
const change = <T>(work: () => Promise<T>) => locked(async () => {
  const before = (await book().list()).map(row => row.baseUrl);
  const result = await work();
  await mirror(before);
  return result;
});

/** Runs before every command. It does something only until there is a list. */
export async function takeOver() {
  const { baseUrl: saved, email } = readStoredConfig();
  const baseUrl = saved && normalize(saved);
  if (!baseUrl || existsSync(listFile())) return;
  // A settings folder that cannot be written leaves the call working from the old files.
  try {
    await locked(async () => {
      const token = !existsSync(listFile()) && storedToken(saved);
      if (!token) return;
      await keep(baseUrl, token, { email });
      await mirror([]);
    });
  } catch { /* See above. */ }
}

/** Stores a new sign-in. */
export function renewed(baseUrl: string, token: string, user: { id?: string; email?: string | null } = {}, gone?: Forgotten[], onlyReads?: boolean) {
  return change(() => keep(server(baseUrl, true).baseUrl, token, { subject: user.id, email: user.email ?? undefined }, gone, onlyReads));
}

/** The same, for who needs only the name of the connection. */
export const signedIn = async (...signIn: Parameters<typeof renewed>) => (await renewed(...signIn)).connection;

/** Without the token. */
export const powersView = ({ scopes, expiresAt }: Omit<Powers, "token">) => ({ scopes, expiresAt });

export async function accounts() {
  const rows = await listed(), current = await book().current();
  return Promise.all(rows.map(async row => {
    const signedIn = !!await tokenOf(row), powers = signedIn ? powersOf(row) : null;
    return { name: nameOf(row, rows), baseUrl: row.baseUrl, email: row.account.email ?? null,
      current: row.id === current?.id, signedIn, powers: powers && powersView(powers) };
  }));
}

/** Stores extra powers beside the sign-in of the person they were approved for, and returns those they replace. */
export function keepPowers(id: string, signIn: { baseUrl: string; token: string; userId: string }, powers: Powers) {
  return locked(async () => {
    const { baseUrl, token, userId } = signIn, list = book(), row = await list.get(id), tokens = row && await list.readTokens(id);
    if (row?.baseUrl !== baseUrl || tokens?.accessToken !== token) throw new Error(t("The connection was signed out, signed in again or removed meanwhile."));
    // One from an earlier version does not know its person yet.
    if (row.account.subject !== userId) await list.replaceTokens(id, tokens, { ...row.account, subject: userId });
    const before = storedPowers(row);
    save(powersFile(id), JSON.stringify({ baseUrl, userId, ...powers }));
    return before;
  });
}

/** Forgets extra powers that the server refused, unless there are new ones by now. */
export const dropPowers = (id: string, token: string) => locked(async () => {
  const row = await book().get(id);
  if (row && storedPowers(row)?.token === token) rmSync(powersFile(id), { force: true });
});

/** Forgets the tokens of a connection, under the lock. Each is in `gone` as soon as it is deleted, so that the caller can end it whatever fails later. */
async function forget(id: string, gone: Forgotten[], onlyPowers = false) {
  const row = await book().get(id);
  if (!row) return;
  const { baseUrl } = row, powers = storedPowers(row), token = onlyPowers ? null : await tokenOf(row);
  rmSync(powersFile(id), { force: true });
  if (powers) gone.push({ baseUrl, token: powers.token, expiresAt: powers.expiresAt });
  if (onlyPowers) return;
  await secrets.remove(id);
  if (token) gone.push({ baseUrl, token });
}

export async function useAccount(reference: string) {
  const { id } = await find(reference);
  await change(() => book().setCurrent(id));
  return (await accounts()).find(row => row.current)!;
}

export async function removeAccount(reference: string, gone: Forgotten[]) {
  const row = await find(reference), name = nameOf(row, await book().list());
  await change(async () => {
    await forget(row.id, gone);
    await book().remove(row.id);
  });
  return { removed: name, current: (await accounts()).find(row => row.current)?.name ?? null };
}

/**
 * Forgets one connection's tokens, or only its extra powers, and keeps it in the list, so `reslope login` can renew it.
 * Without a connection, forgets what an earlier version stored, unless the host has one: that is another path or scheme.
 * Returns false for such an address, which has nothing to forget.
 */
export async function signOut(gone: Forgotten[], baseUrl: string, id?: string, onlyPowers = false) {
  // The old files know nothing of the powers.
  if (id) await (onlyPowers ? locked : change)(() => forget(id, gone, onlyPowers));
  else if (!onlyPowers) {
    if (await onHost(baseUrl)) return false;
    // Not the single `token` file: it names no server, so it is sent to none.
    const file = join(configDir(), "tokens", hostKey(baseUrl)), token = read(file)?.trim();
    try { clearToken(baseUrl); }
    finally { if (token && !existsSync(file)) gone.push({ baseUrl, token }); }
  }
  return true;
}

const proofFile = (address: string) => join(configDir(), "anonymous", createHash("sha256").update(address).digest("hex").slice(0, 32));
/** The name is the server's, and depends on the scheme. */
const isProof = (address: string, cookie: unknown): cookie is string => typeof cookie === "string"
  && (address.startsWith("https:") ? /^__Host-reslope_anon=[\w.~%-]{8,200}$/ : /^reslope_anon=[\w.~%-]{8,200}$/).test(cookie);

/** The proof for exactly this server: the cookie as it is sent. A file that cannot be read is an error, so that nothing takes its place. */
export function storedProof(baseUrl: string): string | null {
  const address = normalize(baseUrl), raw = address === undefined ? null : read(proofFile(address));
  if (address === undefined || raw === null) return null;
  let stored: { baseUrl?: unknown; cookie?: unknown } | null = null;
  try { stored = JSON.parse(raw); } catch { /* Reported below. */ }
  if (stored?.baseUrl === address && isProof(address, stored.cookie)) return stored.cookie;
  throw new Error(t("The file with the proof of what you published without an account cannot be read, so nothing was sent: {file}", { file: proofFile(address) }));
}

/** Stores the first proof for a server and never replaces one. Returns the one that counts: another call may have been first. */
export function keepProof(baseUrl: string, cookie: string) {
  return locked(async () => {
    const { baseUrl: address } = server(baseUrl, true), before = storedProof(address);
    if (before) return before;
    if (!isProof(address, cookie)) throw new Error(t("The server sent a proof that this version does not know"));
    save(proofFile(address), JSON.stringify({ baseUrl: address, cookie }));
    return cookie;
  });
}
