/** What the groups of `reslope admin` share: who may, whole lists, careful writes and the same reports. */
import { InvalidArgumentError } from "commander";
import { quote } from "./arguments.js";
import type { Session } from "./cli.js";
import type { ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT } from "./outcome.js";

const who = "From the command line, the operator token administers a server: put its RESLOPE_PUBLISH_API_TOKEN into RESLOPE_TOKEN. Accounts with a verified address in RESLOPE_ADMIN_EMAILS administer it in the browser.";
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

export function adminTools({ io, client, emit, json, next }: Session) {
  const say = (lines: string[]) => lines.forEach(line => io.out(oneLine(line)));

  /** Why the server refused. Only a code that starts with token_ says that it rejects the token; otherwise this asks it once. `hint` is for a token that it accepts. */
  async function refusal(c: ReslopeClient, error: unknown, hint?: string) {
    const { code } = answer(error)!, refused = code?.startsWith("token_") ? code : await c.refusal();
    const lines = !refused && hint ? [t(hint)] : [describe(error).message, ...refused ? [t("{base} does not accept this token.", { base: c.baseUrl })] : [], t(who)];
    return new CliError(lines.join("\n"), refused ? EXIT.signIn : EXIT.failed, { cause: error, code: refused ?? "administrator_required", denied: false, next: null });
  }
  /** Only the server decides who may. Signing in does not help, so a refusal does not advise it. */
  async function asAdmin<T>(work: (c: ReslopeClient) => Promise<T>) {
    const c = client(false, false);
    if (!c.authenticated) throw new CliError(who, EXIT.signIn, { next: null });
    try { return await work(c); }
    catch (error) {
      const { status, code } = answer(error) ?? {}, powerless = status === 403 && (code === "insufficient_scope" || code === "role_required");
      // A command that knows how it ended has said so.
      if (status !== 401 && !powerless || error instanceof CliError && error.exitCode !== undefined) throw error;
      throw await refusal(c, error);
    }
  }

  /** Sends a change. Without a clear answer nobody knows whether it was saved, and `doubt` says what to do then. */
  async function save<T extends object>(send: () => Promise<T | undefined>, { need = [], doubt = () => t("The server did not confirm the change, so it may have been saved. You can repeat the command: what is already so stays as it is."), next }:
    { need?: (keyof T)[]; doubt?: () => string | Promise<string>; next?: string } = {}) {
    try {
      const saved = await send();
      if (!saved || !Object.keys(saved).length || need.some(key => saved[key] == null)) throw new Error(t("The server sent an empty or incomplete answer."));
      return saved;
    }
    catch (error) {
      const { status, explained } = answer(error) ?? {};
      if (status !== undefined && status < 500 && status !== 408) throw error;
      // Without a message from the server, the client would speak of an upload to resume.
      throw new CliError((status !== undefined && !explained ? t("The server or a gateway answered with status {status} and gave no reason.", { status }) : describe(error).message) + "\n" + await doubt(), undefined, { cause: error, next });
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
  return { say, asAdmin, refusal, save, reports };
}
export type AdminTools = ReturnType<typeof adminTools>;
export type Save = AdminTools["save"];
export const flag = (name: string, value?: string) => value === undefined ? [] : [`--${name}=${quote(value)}`];
