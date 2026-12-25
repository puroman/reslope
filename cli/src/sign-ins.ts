/** `reslope tokens` and `reslope apps`: what else can act for me on the server. And `connectors disconnect`. */
import { constants } from "node:fs";
import { access, lstat, open as openFile, realpath, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { InvalidArgumentError } from "commander";
import { reads } from "./arguments.js";
import { dropPowers } from "./accounts.js";
import { adminTools, count, when } from "./admin-shared.js";
import type { Session } from "./cli.js";
import { ApiError, type AppRow, type ReslopeClient, type TokenRow } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { asking } from "./login.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { approved, covers } from "./powers.js";

interface Flags { dryRun?: true; yes?: true }
/** Each word once. An empty one, or one of dots, would lead to another address. */
export function distinct(words: string[], what: string) {
  if (words.some(word => /^\s*\.{0,2}\s*$/.test(word))) usage(t("{what} is empty or not valid", { what }));
  return [...new Set(words)];
}
/** The name as the server takes it: it is shown to the person who approves. */
function checkName(value: string) {
  const name = value.trim();
  if (name && [...name].length <= 60 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(name)) return name;
  throw new InvalidArgumentError(t("name the program in one line of 1 to 60 visible characters"));
}
const taken = (file: string, exit: number) => new CliError(t("{file} exists already. Name a new file.", { file }), exit);
/** Before a person is asked, so that no token is made that has no place. Gives the real one: a link in the path can change meanwhile. */
async function placeFor(file: string) {
  if (!file.trim() || file === "-") usage("The token is written only to a new file, never to the output. Name one with --out FILE");
  if (await lstat(file).catch(() => null)) throw taken(file, EXIT.usage);
  try {
    const folder = await realpath(dirname(file));
    await access(folder + "/.", constants.W_OK | constants.X_OK);
    return join(folder, basename(file));
  } catch { return usage(t("The folder of {file} is not there, or you cannot write to it", { file })); }
}
/** Straight into the new file, so that the token is never in a second one. */
async function writeSecret(file: string, text: string) {
  const handle = await openFile(file, "wx", 0o600).catch((error: NodeJS.ErrnoException) => { throw error.code === "EEXIST" ? taken(file, EXIT.failed) : error; });
  try { await handle.writeFile(text).finally(() => handle.close()); }
  catch (error) { await rm(file, { force: true }); throw error; }
}
const used = (at: number | null) => at ? t("last used {date}", { date: when(at) }) : t("never used");

/** In the words of packages/ui/account/connected-apps.tsx. */
const powersOfApp = { full: "everything you can do in the browser", change: "read and change your artifacts", read: "only read your artifacts" };
function appView({ id, clientName: name, clientHost: host, scope, connectedAt, lastUsedAt }: AppRow) {
  const words = scope.split(/\s+/), may: keyof typeof powersOfApp = words.includes("session") ? "full" : words.includes("artifacts:write") ? "change" : "read";
  return { id, name, host, access: may, connectedAt, lastUsedAt };
}
/** The host comes before the name, which an app can choose freely and make look like anything. */
const appText = (row: AppRow) => {
  const { id, name, host, access: may, connectedAt, lastUsedAt } = appView(row);
  return [id, host ?? t("(no address: it chose its name itself)"), name, t(powersOfApp[may]), t("since {date}", { date: when(connectedAt) }), used(lastUsedAt)].map(oneLine).join("\t");
};

/** The IDs of the tokens that this connection uses. Undefined for one that the server does not name, null for none. */
interface Own { everyday?: string | null; powers?: string | null }
type Place = "sign-in" | "extra-powers" | "RESLOPE_TOKEN" | null;

export function signIns(session: Session) {
  const { io, program, client, make, context, chosen, emit, next, err, confirmation } = session;
  const { say, asAdmin, save } = adminTools(session), { inTurn, changed, line, look } = tools(session);
  const asks = t("It always shows first what ends. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json.");
  const allow = t("Needs the power sign-ins: reslope login --allow sign-ins.");

  async function own(c: ReslopeClient): Promise<Own> {
    const { everyday } = chosen().selection!, idOf = async (c: ReslopeClient) => (await c.me()).token?.id;
    return { powers: await idOf(c), everyday: everyday ? await idOf(make(c.baseUrl, everyday).setContext(context())).catch(error => {
      // It has ended already.
      if (answer(error)?.status === 401 && answer(error)!.code?.startsWith("token_")) return null;
      throw error;
    }) : null };
  }
  const place = (id: string, { everyday, powers }: Own): Place | undefined => id === everyday ? "sign-in" : id === powers ? process.env.RESLOPE_TOKEN ? "RESLOPE_TOKEN" : "extra-powers"
    : everyday === undefined || powers === undefined ? undefined : null;
  const places = { "sign-in": "this connection: everyday sign-in", "extra-powers": "this connection: extra powers", "RESLOPE_TOKEN": "the token in RESLOPE_TOKEN" };
  const tokenView = ({ id, name, createdAt, lastUsedAt, scopes, expiresAt }: TokenRow, uses: Own) => ({ id, name, createdAt, lastUsedAt, powers: scopes, expiresAt, usedHere: place(id, uses) });
  const tokenText = (row: TokenRow, uses: Own) => {
    const here = place(row.id, uses);
    return [row.id, row.name, t("created {date}", { date: when(row.createdAt) }), used(row.lastUsedAt), row.scopes.length ? t("extra powers: {scopes}", { scopes: row.scopes.join(", ") }) : t("no extra powers"),
      row.expiresAt ? t("until {date}", { date: when(row.expiresAt) }) : t("no end"), ...here ? [t(places[here])] : []].map(oneLine).join("\t");
  };

  /** Shows what was named, asks, and ends one after the other. The one in `last` goes last. `after` gets what is certain to have ended. */
  async function end<T extends { id: string }>(kind: "tokens" | "apps", ids: string[], { dryRun }: Flags, confirm: (question: string[]) => Promise<void>, rows: T[],
    { view, text, send, title, effects, last, after }: { view: (row: T) => object; text: (row: T) => string; send: (id: string) => Promise<{ ok?: true }>; title: string; effects: string[]; last?: string; after?: (ended: string[]) => Promise<void> }) {
    const list = next(kind + " list"), missing = ids.filter(id => !rows.some(row => row.id === id));
    if (missing.length) throw new CliError(t("Nothing was ended. Not in your list: {ids}", { ids: missing.join(", ") }), EXIT.failed, { code: "not_found", next: list });
    const order = [...ids.filter(id => id !== last), ...ids.filter(id => id === last)], found = order.map(id => rows.find(row => row.id === id)!), lines = found.map(row => "  " + text(row));
    if (dryRun) return emit({ [kind]: found.map(view), ended: [], unclear: [], notEnded: order, effects, dryRun }, () => say([t("Nothing was sent. This would happen:"), title, ...lines, ...effects]));
    await confirm([title + "?", ...lines, ...effects]);
    // Not found can mean that it ended meanwhile, or that something in front of the server answered. The list shows which.
    const lookThere = (error: CliError) => answer(error)?.status === 404 ? new CliError(error.message, error.exitCode, { cause: error, next: list }) : error;
    const result = await inTurn(order, send, "ok", () => list).catch(error => { throw lookThere(error); }), { done, unclear, left, failure } = result;
    await after?.(done);
    emit({ [kind]: found.map(view), ended: done, unclear, notEnded: left, effects, changed: changed(result) }, () => say([...line("Ended: {slugs}", done), ...line("May have ended: {slugs}", unclear), ...line("Not ended: {slugs}", left)]));
    if (failure) throw lookThere(failure);
  }
  const ending = (command: ReturnType<typeof program.command>) => command.option("--dry-run", t("show what would end, and change nothing")).option("--yes", t("do it without asking"));

  const tokens = program.command("tokens").description(t("My personal tokens: list them, end them, and make one for another program"));
  reads(tokens.command("list")).description(t("Show my tokens with their last use, extra powers and end, and which of them this connection uses")).addHelpText("after", allow)
    .action(() => asAdmin(async c => {
      const { tokens: rows } = await c.tokens(), uses = await own(c).catch((): Own => ({}));
      emit({ tokens: rows.map(row => tokenView(row, uses)) }, () => {
        say([count(rows.length, "{n} token", "{n} tokens")]);
        rows.forEach(row => io.out(tokenText(row, uses)));
      });
    }, "sign-ins"));
  ending(tokens.command("revoke").description(t("End tokens on the server. Whatever uses them is signed out at once")).argument("<id...>", t("token IDs from tokens list")))
    .addHelpText("after", [allow, asks, t("The everyday sign-in of this connection is refused: reslope logout ends that one. Its extra powers can be ended here, as the last of several.")].join(" "))
    .action(async (names: string[], flags: Flags) => {
      const ids = distinct(names, t("A token ID")), confirm = confirmation(flags.yes ?? flags.dryRun);
      await asAdmin(async c => {
        const uses = await own(c), { tokens: rows } = await c.tokens();
        if (uses.everyday === undefined || !uses.powers) throw new CliError("Nothing was ended. The server does not say which tokens this connection uses, so one of them could be the wrong one.", EXIT.failed, { code: "not_supported" });
        if (uses.everyday && ids.includes(uses.everyday)) throw new CliError(t("Nothing was ended. {id} is the everyday sign-in of this connection. To sign out here and end it: {command}", { id: uses.everyday, command: next("logout") }), EXIT.usage, { code: "own_sign_in", next: null });
        const mine = ids.includes(uses.powers), here = place(uses.powers, uses);
        const effects = [t("Every program that uses one of them is signed out at once, and it cannot be undone. Artifacts stay as they are."),
          ...mine ? [t(here === "RESLOPE_TOKEN" ? "One of them is the token in RESLOPE_TOKEN: replace it or unset it afterwards." : "One of them holds the extra powers of this connection. It goes last, and you stay signed in.")] : []];
        const { connection, token } = chosen().selection!;
        await end("tokens", ids, flags, confirm, rows, { view: row => tokenView(row, uses), text: row => tokenText(row, uses), send: id => c.revokeToken(id), title: count(ids.length, "End {n} token", "End {n} tokens"), effects, last: uses.powers,
          // If the file cannot be changed, the next command finds out that they have ended.
          after: async ended => { if (connection && ended.includes(uses.powers!)) await dropPowers(connection.id, token!).catch(() => {}); } });
      }, "sign-ins");
    });
  tokens.command("create").description(t("Make a personal token for another program, and write it to a new file. A person approves it in the browser"))
    .argument("<name>", t("name of the program, to find the token in the list again"), checkName)
    .requiredOption("--out <file>", t("write the token to this new file, which only you can read"))
    .option("--no-open", t("do not try to open the browser"))
    .addHelpText("after", t("The token does what your everyday sign-in does, without extra powers, and has no end. It is never printed. This connection stays as it is. If another account approves, or the file cannot be written, the new token is ended. End it later with reslope tokens revoke."))
    .action(async (name: string, { out: file, open }: { out: string; open: boolean }) => {
      const place = await placeFor(file);
      const signedIn = client(), { user: person } = await signedIn.me(), c = make(signedIn.baseUrl, null).setContext(context());
      if (!person) throw new CliError("This needs a personal sign-in: the token in use belongs to no account.", EXIT.failed, { code: "personal_sign_in_required", denied: true });
      if (!(await c.features()).includes("token-scopes")) throw new CliError(t("{base} cannot name a token for another program: its version is too old.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
      const start = await asking(session, open)(c, { name });
      err(t("A person has to open the link and approve, as {account}. An agent cannot.", { account: oneLine(person.email ?? person.id) }));
      const id = await approved(session, c, start, person, async ({ token, scopes }, me) => {
        if (scopes?.length) throw new CliError("The server gave the token powers that nobody asked for.", EXIT.failed, { code: "other_powers" });
        await writeSecret(place, token + "\n");
        return me.token?.id ?? null;
      });
      emit({ created: true, id, name, file, email: person.email ?? null, baseUrl: c.baseUrl }, () => say([t("Token \"{name}\" written to {file}. Only you can read the file.", { name, file }), ...id ? [t("End it with: {command}", { command: next("tokens revoke", id) })] : []]));
    });

  const apps = program.command("apps").description(t("The apps that are connected to my account: list and disconnect them"));
  reads(apps.command("list")).description(t("Show connected apps, what each may do, since when, and its last use")).addHelpText("after", allow)
    .action(() => asAdmin(async c => {
      const { connections: rows } = await c.apps();
      emit({ apps: rows.map(appView) }, () => {
        say([count(rows.length, "{n} connected app", "{n} connected apps")]);
        rows.forEach(row => io.out(appText(row)));
      });
    }, "sign-ins"));
  ending(apps.command("disconnect").description(t("Disconnect apps from my account")).argument("<id...>", t("IDs from apps list"))).addHelpText("after", [allow, asks].join(" "))
    .action(async (names: string[], flags: Flags) => {
      const ids = distinct(names, t("An app ID")), confirm = confirmation(flags.yes ?? flags.dryRun);
      await asAdmin(async c => {
        await end("apps", ids, flags, confirm, (await c.apps()).connections, { view: appView, text: appText, send: id => c.disconnectApp(id), title: count(ids.length, "Disconnect {n} app", "Disconnect {n} apps"),
          effects: [t("A disconnected app cannot reach your account any more, until you connect it again. What it published or changed stays.")] });
      }, "sign-ins");
    });

  ending(program.commands.find(command => command.name() === "connectors")!.command("disconnect").description(t("Remove the stored key or connection of a Live connector"))
    .argument("<slug>").argument("<name>", t("connector name from connectors status")))
    .addHelpText("after", [t("Only the owner of the artifact can do it."), allow, asks].join(" "))
    .action(async (slug: string, name: string, { dryRun, yes }: Flags) => {
      distinct([slug], t("An artifact identifier"));
      distinct([name], t("A connector name"));
      const confirm = confirmation(yes ?? dryRun);
      await asAdmin(async c => {
        // A token that has ended would only find no artifact here.
        const { user, token } = await c.me();
        // As the server refuses the removal itself, but before anything is shown or asked.
        if (!covers(token?.scopes ?? [], "sign-ins")) throw new ApiError(user ? 403 : 401, "Sign in with a personal account", user && { code: "insufficient_scope", scope: "sign-ins" });
        const { connectors } = await c.connectors(slug), found = connectors.find(row => row.name === name);
        if (!found) throw new CliError(t("{slug} has no connector named {name}. It has: {names}", { slug, name, names: connectors.map(row => oneLine(row.name)).join(", ") || "-" }), EXIT.failed, { code: "not_found" });
        const { host, state } = found, view = { slug, connector: { name, host, state } };
        if (found.addedAt === null) return emit({ ...view, changed: false }, () => say([t("Nothing changed. No key or connection is stored for {name}.", { name })]));
        const title = t("Remove the key or connection of {name} ({host}) from {slug}", { name, host, slug });
        const effects = [t("The connector stops: the artifact gets no new data from {host} until its owner connects it again in the browser. Data that it brought already stays.", { host }),
          t("Only this server forgets it. A key stays valid at {host} until you end it there.", { host })];
        if (!dryRun) {
          await confirm([title + "?", ...effects]);
          await save(() => c.removeConnectorKey(slug, name), { need: ["ok"], ...look(next("connectors status", slug)) });
        }
        emit({ ...view, effects, changed: true, dryRun }, () => say([...dryRun ? [t("Nothing was sent. This would happen:")] : [], title, ...effects]));
      }, "sign-ins");
    });
}
