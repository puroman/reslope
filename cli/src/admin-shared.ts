/** What the groups of `reslope admin` share: who may, whole lists, careful writes and the same reports. */
import { InvalidArgumentError } from "commander";
import { dropPowers } from "./accounts.js";
import { quote } from "./arguments.js";
import type { Session } from "./cli.js";
import { isRefusal, NOT_ADMITTED, NotSent, type ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT, notAdmitted } from "./outcome.js";
import { covers, wordFor, type Need, type Power } from "./powers.js";

/** Who may, by the power that a command needs. */
const who: Record<Power, string> = {
  "admin": "An administrator of the server can use {command}: a person approves it in the browser, and it lasts 30 days.",
  "workspaces": "An administrator of the workspace can use {command}: a person approves it in the browser, and it lasts 30 days.",
  "sign-ins": "A person can allow it with {command} in the browser.",
  "connectors": "The owner of the artifact can allow it with {command} in the browser, and it lasts 30 days.",
  "artifacts": "An administrator of the artifact's workspace can use {command}: a person approves it in the browser, and it lasts 30 days.",
};
/** What the server refuses to the operator token, because it is about what belongs to a person. */
const ownOnly = (power: Need) => power === "sign-ins" || power === "connectors";
const ways = (power: Power, command: string, personal?: true) =>
  t(who[power], { command }) + (personal || ownOnly(power) ? "" : " " + t("The other way is the operator token: put the server's RESLOPE_PUBLISH_API_TOKEN into RESLOPE_TOKEN."));
const withoutArtifacts = "This sign-in does not include downloading anybody's artifact or changing who can open it. One where the power admin is approved now does.";
const withoutSharing = "This sign-in does not include changing who can open the artifacts of others.";
/** Who can give the role that is missing. */
const giver: Record<Power, string> = { "admin": "This account does not administer the server. Whoever runs the server can add its verified address to RESLOPE_ADMIN_EMAILS.",
  "workspaces": "This account does not administer the workspace. An administrator of the workspace or of the server can give it that role.",
  "sign-ins": "Only the owner of the artifact can do this.",
  "connectors": "Only the owner of the artifact can do this.",
  "artifacts": "This account administers neither the server nor a workspace. An administrator of the workspace or of the server can give it that role." };
/** The most rows the server sends at once, and the most characters it searches for. */
export const PAGE = 200;
export const searchText = (text: string | null) => text?.slice(0, PAGE) ?? "";

export function size(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let unit = 0;
  for (; bytes >= 1024 && unit < units.length - 1; unit++) bytes /= 1024;
  return (unit && bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)) + units[unit];
}
export const when = (ms: number) => new Date(ms).toISOString();
export const count = (n: number, one: string, many: string) => t(n === 1 ? one : many, { n });

export const checkReason = (value: string) => {
  const reason = value.trim();
  if (reason && reason.length <= 500) return reason;
  throw new InvalidArgumentError(t("give a reason of 1 to 500 characters"));
};
export const checkCursor = (value: string) => {
  if (/^\d{1,9}$/.test(value)) return Number(value);
  throw new InvalidArgumentError(t("cursor must be the nextCursor of a page"));
};

export interface Part<T> { rows: T[]; total: number }
/** Every row of a list. A row that changes meanwhile moves between the pages, so the number has to fit. */
export async function everyRow<T extends { id: string }>(read: (page: { limit: number; offset: number }) => Promise<Part<T>>) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const found = new Map<string, T>();
    let seen = 0, total: number;
    do {
      const page = await read({ limit: PAGE, offset: seen });
      total = page.total;
      seen += page.rows.length;
      for (const row of page.rows) found.set(row.id, row);
    } while (seen < total);
    if (found.size === total) return [...found.values()];
  }
  throw new CliError("The list kept changing while it was read. Try again.", EXIT.changed);
}

export interface Listing<T> extends Part<T> { cursor: number; limit: number; command: string; flags: string[]; found: string; none: string }
export interface Report<T> { title: string; before: T; after: T; effects: string[]; dryRun?: true; unchecked?: string; more?: object }

export function adminTools({ io, client, chosen, emit, json, next, login, make, base }: Session) {
  const say = (lines: string[]) => lines.forEach(line => io.out(oneLine(line)));
  /** Whether administrators of a workspace may use the power `artifacts` there. Asked without a token, and only to give advice. */
  const servesWorkspaces = async () => { try { return (await make(base(), null).features()).includes("workspace-admin-sharing"); } catch { return false; } };
  /** What is missing, whom to ask for it, and the command. Only the powers somebody has can tell which of the two administrators of artifacts they are. */
  async function lacking(power: Need, personal?: true, scopes = chosen().selection?.powers?.scopes ?? []) {
    const command = (word: Power) => next("login --allow " + word), either = power === "artifacts" && !scopes.includes("admin") && await servesWorkspaces(), unknown = either && !["workspaces", "artifacts"].some(scope => scopes.includes(scope));
    const word = unknown || power === "artifacts" && !either ? "admin" : wordFor(power);
    return { allow: command(word), way: (unknown ? t(who.artifacts, { command: command("artifacts") }) + " " : "") + ways(word, command(word), personal), why: word === "artifacts" ? withoutSharing : ["artifacts", "download"].includes(power) ? withoutArtifacts : undefined };
  }

  /** Why a command that needs this power was refused. With RESLOPE_TOKEN set, a new sign-in would not be used, so there is no `next`. */
  async function refusal(c: ReslopeClient, error: unknown, power: Need, personal?: true) {
    const { status, code, body } = answer(error)!, { connection, token } = chosen().selection!, scope = (body as { scope?: string } | null)?.scope ?? "";
    if (code === "role_required") return new CliError([describe(error).message, t(giver[Object.hasOwn(giver, scope) && (scope !== "artifacts" || await servesWorkspaces()) ? scope as Power : "admin"])].join("\n"), EXIT.failed, { cause: error, code, denied: false, next: null });
    const scoped = code === "insufficient_scope", { refused, able, scopes } = code?.startsWith("token_") ? { refused: code } : scoped && power !== "artifacts" ? {} : await c.standing();
    // Not the token but the change was refused, like removing the last administrator. Or nobody can tell.
    if (status === 403 && !scoped && (able || refused === undefined)) return error;
    // The powers stay: they work again when the server admits the account.
    if (refused === NOT_ADMITTED) return new CliError([describe(error).message, ...code === refused ? [] : [notAdmitted()]].join("\n"), EXIT.signIn, { cause: error, code: refused, denied: false, next: null });
    // There may be new ones by now, and a folder that cannot be written must not hide the refusal.
    if (refused && connection) await dropPowers(connection.id, token!).catch(() => {});
    const { allow, way, why } = await lacking(power, personal, scopes), lines = [scoped ? t(why ?? "This token was not given the power {power}.", { power }) : describe(error).message, ...refused ? [t("{base} does not accept this token.", { base: c.baseUrl })] : [], way];
    if (process.env.RESLOPE_TOKEN && (scoped || refused)) lines.push(t("RESLOPE_TOKEN goes first: replace it, or unset it to use a sign-in."));
    return new CliError(lines.join("\n"), refused || scoped ? EXIT.signIn : EXIT.failed,
      { cause: error, code: refused ?? (scoped ? code : ownOnly(power) ? "personal_sign_in_required" : "administrator_required"), denied: false, next: (refused || scoped) && !process.env.RESLOPE_TOKEN ? allow : null });
  }
  /** Runs a command that needs a power. The token is the one with extra powers, or RESLOPE_TOKEN; the everyday sign-in is never sent. Only the server decides who may. `personal` is for what the server refuses to the operator token. */
  async function asAdmin<T>(work: (c: ReslopeClient) => Promise<T>, power: Need = "admin", personal?: true) {
    const c = client(false, false), { selection } = chosen();
    if (!process.env.RESLOPE_TOKEN && !(selection!.empowered && covers(selection!.powers!.scopes, power))) {
      const { allow, way, why } = await lacking(power, personal), signedIn = c.authenticated;
      throw new CliError([t(signedIn && why ? why : signedIn ? "This sign-in has no extra powers for this command, or they have ended." : "This command needs a sign-in with extra powers. Sign in first: {login}", { login: login() }), way].join("\n"),
        EXIT.signIn, { code: signedIn ? "insufficient_scope" : "sign_in_required", next: signedIn ? allow : login() });
    }
    try { return await work(c); }
    catch (error) {
      const { status, body } = answer(error) ?? {};
      // A command that knows how it ended has said so.
      if (status !== 401 && status !== 403 || error instanceof CliError && error.exitCode !== undefined) throw error;
      const { scope } = (body ?? {}) as { scope?: Power };
      throw await refusal(c, error, scope && scope !== "artifacts" && Object.hasOwn(who, scope) ? scope : power, personal);
    }
  }

  /** Sends a change. Without a clear answer nobody knows whether it was saved, and `doubt` says what to do then. */
  async function save<T extends object>(send: () => Promise<T | undefined>, { need = [], doubt = () => t("The server did not confirm the change, so it may have been saved. You can repeat the command: what is already so stays as it is."), next }:
    { need?: (keyof T)[]; doubt?: () => string | Promise<string>; next?: string } = {}) {
    try {
      const saved = await send();
      if (!saved || !Object.keys(saved).length || need.some(key => saved[key] == null || key === "ok" && saved[key] !== true)) throw new Error(t("The server sent an empty or incomplete answer."));
      return saved;
    }
    catch (error) {
      const { status, explained, note } = answer(error) ?? {};
      if (isRefusal(status) || error instanceof NotSent || error instanceof CliError && error.exitCode !== undefined) throw error;
      // Without a message from the server, the client would speak of an upload to resume.
      throw new CliError((status !== undefined && !explained ? [t("The server or a gateway answered with status {status} and gave no reason.", { status }), note].filter(Boolean).join("\n") : describe(error).message) + "\n" + await doubt(), undefined, { cause: error, next });
    }
  }

  /** The reports about one kind of row. `kind` is its word in --json. */
  function reports<T>(kind: string, { view, line, name }: { view: (row: T) => object; line: (row: T) => string; name: (row: T) => string }) {
    return {
      changed({ title, before, after, effects, dryRun, unchecked, more }: Report<T>) {
        const open = dryRun && unchecked;
        emit({ [kind]: view(after), changed: true, before: view(before), effects, ...more, dryRun, ...open && { notChecked: open } }, () => {
          if (dryRun) say([t("Nothing was sent. This would happen:")]);
          say([title + ": " + name(after), ...effects.map(line => "  " + line), ...open ? [t("Not checked: {line}", { line: open })] : []]);
        });
      },
      unchanged: (row: T, note?: string) => emit({ [kind]: view(row), changed: false }, () => {
        io.out(t("Nothing changed: {row}", { row: line(row) }));
        if (note) say([note]);
      }),
      page({ rows, total, cursor, limit, command, flags, found, none }: Listing<T>) {
        const end = cursor + rows.length, more = rows.length > 0 && end < total;
        // Behind the last page the server does not know the total.
        emit({ [kind + "s"]: rows.map(view), total: rows.length || !cursor ? total : null, nextCursor: more ? String(end) : null }, () => {
          say([rows.length ? t(found, { from: cursor + 1, end, total }) : t(none)]);
          for (const row of rows) io.out(line(row));
        });
        if (more) io.err(t("Next page: {command}", { command: next([command, ...flags, "--limit " + limit, "--cursor " + end, ...json() ? ["--json"] : []].join(" ")) }));
      },
    };
  }
  return { say, asAdmin, save, reports };
}
export type AdminTools = ReturnType<typeof adminTools>;
export type Save = AdminTools["save"];
export const flag = (name: string, value?: string) => value === undefined ? [] : [`--${name}=${quote(value)}`];
