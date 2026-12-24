/**
 * The connections this machine holds, one account on one server each. `connections.json` lists them and
 * `credentials/<id>` holds each token. The current one is also written to `config.json` and `tokens/<host>`,
 * where earlier versions look, and a sign-in or sign-out made by such a version is taken over from there.
 */
import { mkdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { clearToken, configDir, hostKey, readStoredConfig, resolveBaseUrl, save, storedToken, writeStoredConfig, writeToken } from "./config.js";
import { createConnections, type Account, type Connection, type SecretStore } from "./connections/index.js";
import { server } from "./connections/server.js";
import { t } from "./i18n.js";

export class AccountError extends Error { override name = "AccountError"; }

export interface Selection {
  baseUrl: string;
  token: string | null;
  /** The listed connection the call acts as. Absent with RESLOPE_TOKEN and for a server that is not listed. */
  connection?: { id: string; name: string; current: boolean };
}

const listFile = () => join(configDir(), "connections.json");
const secretFile = (id: string) => join(configDir(), "credentials", id);

function read(path: string) {
  try { return readFileSync(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

const secrets: SecretStore = {
  async read(id) { const raw = read(secretFile(id)); return raw ? JSON.parse(raw) : null; },
  async write(id, secret) { save(secretFile(id), JSON.stringify(secret)); },
  async remove(id) { rmSync(secretFile(id), { force: true }); },
};
const book = () => createConnections({
  secrets, store: { async read() { return read(listFile()); }, async write(json) { save(listFile(), json); } },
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
const nameOf = (row: Connection, rows: Connection[]) => rows.filter(other => other.label === row.label).length > 1 ? row.id : row.label;

function ambiguous(what: string, found: Connection[], rows: Connection[]): never {
  throw new AccountError([
    t("{what} matches several connections. Choose one with --account <name>:", { what }),
    ...found.map(row => `  ${nameOf(row, rows)}  ${row.account.email ?? t("(unknown account)")}  ${row.baseUrl}`),
  ].join("\n"));
}

/** A name, or an account, server address or host that only one connection has. */
async function find(reference: string) {
  const rows = await book().list();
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
  return (await book().list().catch(() => [])).filter(row => row.baseUrl === address);
};

async function chosen(row: Connection, baseUrl: string): Promise<Selection> {
  const rows = await book().list(), current = await book().current();
  return { baseUrl, token: await tokenOf(row), connection: { id: row.id, name: nameOf(row, rows), current: row.id === current?.id } };
}

export interface Request {
  account?: string;
  base?: string;
  /** The server a linked folder belongs to. */
  folder?: string;
  /** Ignore RESLOPE_TOKEN, to act on what is stored. */
  stored?: boolean;
}

/** Which server and token one call uses. Nothing is returned when no server is configured. */
export async function select({ account, base, folder, stored }: Request): Promise<Selection | undefined> {
  const override = stored ? undefined : process.env.RESLOPE_TOKEN;
  if (account !== undefined) {
    const row = await byName(account, base);
    if (override) throw new AccountError(t("--account uses that connection's own token. Unset RESLOPE_TOKEN to use it."));
    return chosen(row, row.baseUrl);
  }
  // RESLOPE_URL and RESLOPE_TOKEN keep a call on their server, whatever a folder says.
  const linked = folder && !base && !process.env.RESLOPE_URL && !override && (await onServer(folder)).length ? folder : undefined;
  const baseUrl = linked ?? resolveBaseUrl(base);
  if (!baseUrl) return;
  if (override) return { baseUrl, token: override };
  const rows = await onServer(baseUrl);
  if (!rows.length) return { baseUrl, token: storedToken(baseUrl) };
  const current = await book().current();
  const row = rows.find(row => row.id === current?.id) ?? (rows.length > 1 ? ambiguous(baseUrl, rows, await book().list()) : rows[0]);
  return chosen(row, baseUrl);
}

export const loginServer = async (account?: string, base?: string) =>
  account === undefined ? resolveBaseUrl(base) : (await byName(account, base)).baseUrl;

/** Renews the connection of this account on this server, or adds one, and makes it current. */
async function keep(baseUrl: string, token: string, account: Account) {
  const list = book(), rows = await list.list();
  const same = ({ subject, email }: Account) => subject && account.subject ? subject === account.subject
    : email || account.email ? email === account.email : !subject && !account.subject;
  let row = rows.find(row => row.baseUrl === baseUrl && same(row.account));
  if (row) await list.replaceTokens(row.id, { accessToken: token });
  else {
    const { hostname } = new URL(baseUrl);
    const host = /^([\d.]+|\[.*\]|localhost)$/.test(hostname) ? hostname : hostname.split(".")[0];
    const user = account.email?.split("@")[0].replace(/[^\w.+-]/g, "");
    const stem = user ? user + "@" + host : host;
    let label = stem;
    for (let n = 2; rows.some(row => row.label === label); n++) label = stem + "-" + n;
    row = await list.add({ baseUrl, account, label, allowInsecureHttp: true }, { accessToken: token });
  }
  await list.setCurrent(row.id);
  return row.label;
}

/** Writes the current connection where earlier versions read it. */
async function mirror() {
  const row = await book().current();
  if (!row) return writeStoredConfig({ baseUrl: undefined, email: undefined });
  const token = await tokenOf(row);
  if (token) writeToken(row.baseUrl, token);
  else clearToken(row.baseUrl);
  writeStoredConfig({ baseUrl: row.baseUrl, email: row.account.email });
}

/** Removes the copy under `tokens/`, unless it holds the token of another account on that host. */
async function unmirror(row: Connection) {
  const token = await tokenOf(row);
  let shared = false;
  for (const other of await book().list())
    if (other.id !== row.id && hostKey(other.baseUrl) === hostKey(row.baseUrl) && await tokenOf(other)) shared = true;
  if (!shared || storedToken(row.baseUrl) === token) clearToken(row.baseUrl);
}

/** What an earlier version changed: its sign-in becomes a connection, and its sign-out is honoured. */
async function difference() {
  const { baseUrl: saved, email } = readStoredConfig();
  const baseUrl = saved && normalize(saved);
  if (!baseUrl) return;
  const token = storedToken(saved);
  if (!token) {
    const current = await book().current();
    if (current?.baseUrl !== baseUrl || !await tokenOf(current)) return;
    return () => secrets.remove(current.id);
  }
  for (const row of await book().list())
    if (hostKey(row.baseUrl) === hostKey(baseUrl) && await tokenOf(row) === token) return;
  return () => keep(baseUrl, token, { email });
}

/** Runs before every command. The first run takes over the stored server and token. */
export async function takeOver() {
  // A settings folder that cannot be written, or a newer list, leaves the call working from the old files.
  try { if (await difference()) await locked(async () => (await difference())?.()); }
  catch { /* See above. */ }
}

export function signedIn(baseUrl: string, token: string, user: { id?: string; email?: string } = {}) {
  return locked(async () => {
    const name = await keep(server(baseUrl, true).baseUrl, token, { subject: user.id, email: user.email });
    await mirror();
    return name;
  });
}

export async function accounts() {
  const rows = await book().list(), current = await book().current();
  return Promise.all(rows.map(async row => ({
    name: nameOf(row, rows), baseUrl: row.baseUrl, email: row.account.email ?? null,
    current: row.id === current?.id, signedIn: !!await tokenOf(row),
  })));
}

export async function useAccount(reference: string) {
  const { id } = await find(reference);
  await locked(async () => {
    await book().setCurrent(id);
    await mirror();
  });
  return (await accounts()).find(row => row.current)!;
}

export async function removeAccount(reference: string) {
  const row = await find(reference), name = nameOf(row, await book().list());
  await locked(async () => {
    const wasCurrent = (await book().current())?.id === row.id;
    await unmirror(row);
    await book().remove(row.id);
    if (wasCurrent) await mirror();
  });
  return { removed: name, current: (await accounts()).find(row => row.current)?.name ?? null };
}

/** Forgets one connection's token and keeps it in the list, so `reslope login` can renew it. */
export function signOut(id: string) {
  return locked(async () => {
    const row = await book().get(id);
    if (!row) return;
    await unmirror(row);
    await secrets.remove(id);
  });
}
