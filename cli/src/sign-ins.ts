/** `reslope tokens` and `reslope apps`: what else can act for me on the server. And `connectors disconnect`. */
import { InvalidArgumentError } from "commander";
import { reads } from "./arguments.js";
import { dropPowers } from "./accounts.js";
import { adminTools, count, when } from "./admin-shared.js";
import type { Session } from "./cli.js";
import { ApiError, tokenEnded, type AppRow, type ReslopeClient, type TokenRow } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { asking, checkReads, readRequest } from "./login.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { approved, covers } from "./powers.js";
import { placeFor, writePrivate } from "./saved-files.js";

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

  /** As the server refuses the change itself, but before anything is shown or asked. */
  async function empowered(c: ReslopeClient) {
    const { user, token } = await c.me();
    if (!covers(token?.scopes ?? [], "sign-ins")) throw new ApiError(user ? 403 : 401, "Sign in with a personal account", user && { code: "insufficient_scope", scope: "sign-ins" });
  }
  async function own(c: ReslopeClient): Promise<Own> {
    const { everyday } = chosen().selection!, idOf = async (c: ReslopeClient) => (await c.me()).token?.id;
    return { powers: await idOf(c), everyday: everyday ? await idOf(make(c.baseUrl, everyday).setContext(context())).catch(error => {
      // It has ended already.
      if (tokenEnded(answer(error))) return null;
      throw error;
    }) : null };
  }
  const place = (id: string, { everyday, powers }: Own): Place | undefined => id === everyday ? "sign-in" : id === powers ? process.env.RESLOPE_TOKEN ? "RESLOPE_TOKEN" : "extra-powers"
    : everyday === undefined || powers === undefined ? undefined : null;
  const places = { "sign-in": "this connection: everyday sign-in", "extra-powers": "this connection: extra powers", "RESLOPE_TOKEN": "the token in RESLOPE_TOKEN" };
  const tokenView = ({ id, name, createdAt, lastUsedAt, access = "full", scopes, expiresAt }: TokenRow, uses: Own) => ({ id, name, createdAt, lastUsedAt, access, powers: scopes, expiresAt, usedHere: place(id, uses) });
  const tokenText = (row: TokenRow, uses: Own) => {
    const here = place(row.id, uses);
    return [row.id, row.name, t("created {date}", { date: when(row.createdAt) }), used(row.lastUsedAt), row.scopes.length ? t("extra powers: {scopes}", { scopes: row.scopes.join(", ") }) : t(row.access === "read" ? "only reads" : "no extra powers"),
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
  reads(tokens.command("list")).description(t("Show my tokens with their last use, what they may do, their end, and which of them this connection uses")).addHelpText("after", allow)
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
    .option("--read-only", t("make a token that can only read"))
    .option("--no-open", t("do not try to open the browser"))
    .addHelpText("after", t("The token publishes and changes what you can, without extra powers, and has no end, also if the sign-in here can only read. With --read-only it reads what you can read and changes nothing. It is never printed. This connection stays as it is. If another account approves, or the file cannot be written, the new token is ended. End it later with reslope tokens revoke."))
    .action(async (name: string, { out: file, open, readOnly }: { out: string; open: boolean; readOnly?: true }) => {
      if (!file.trim() || file === "-") usage("The token is written only to a new file, never to the output. Name one with --out FILE");
      const place = await placeFor(file);
      const signedIn = client(), { user: person } = await signedIn.me(), c = make(signedIn.baseUrl, null).setContext(context());
      if (!person) throw new CliError("This needs a personal sign-in: the token in use belongs to no account.", EXIT.failed, { code: "personal_sign_in_required", denied: true });
      if (!(await c.features()).includes("token-scopes")) throw new CliError(t("{base} cannot name a token for another program: its version is too old.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
      const start = await asking(session, open)(c, readOnly ? await readRequest(c, name) : { name });
      err(t("A person has to open the link and approve, as {account}. An agent cannot.", { account: oneLine(person.email ?? person.id) }));
      const id = await approved(session, c, start, person, async (reply, me) => {
        const { token, scopes } = reply;
        if (readOnly) checkReads(reply.access, me.token?.access);
        if (scopes?.length) throw new CliError("The server gave the token powers that nobody asked for.", EXIT.failed, { code: "other_powers" });
        await writePrivate(place, token + "\n");
        return me.token?.id ?? null;
      });
      emit({ created: true, id, name, access: readOnly ? "read" : "full", file, email: person.email ?? null, baseUrl: c.baseUrl }, () => say([t("Token \"{name}\" written to {file}. Only you can read the file.", { name, file }), ...readOnly ? [t("It can only read.")] : [], ...id ? [t("End it with: {command}", { command: next("tokens revoke", id) })] : []]));
    });

  /** A server without the feature lets only a browser approve. */
  async function approvals(c: ReslopeClient) {
    if (!(await c.features()).includes("token-approvals")) throw new CliError(t("{base} lets only a browser approve: its version is too old.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
  }
  const approving = (command: ReturnType<typeof program.command>) => command.option("--dry-run", t("show what asks for access, and approve nothing")).option("--yes", t("do it without asking"));
  const mine = t("Approve only what you started yourself. --dry-run shows what asks. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json.");

  approving(tokens.command("approve").description(t("Approve a program that shows a sign-in code, and give it a token for my account")).argument("<code>", t("the eight letters that the program shows")))
    .addHelpText("after", [allow, mine, t("The new token gets only powers that you have here, and ends no later than they do. For anything else approve in the browser.")].join(" "))
    .action(async (code: string, { dryRun, yes }: Flags) => {
      const confirm = confirmation(yes ?? dryRun);
      await asAdmin(async c => {
        await approvals(c);
        // Without the powers that were shown, the server approves nothing and names them.
        const asked = await c.approveDevice(code).then(() => { throw new Error(t("The server sent an empty or incomplete answer.")); }, error => {
          const { code, body } = answer(error) ?? {};
          if (code !== "confirm_scopes") throw error;
          return body as { name?: string | null; scopes: string[]; expiresAt: number };
        });
        const { name = null, scopes, expiresAt } = asked, view = { name, powers: scopes.filter(scope => scope !== "read"), access: scopes.includes("read") ? "read" : "full", expiresAt };
        const title = t("Give {name} a token for your account", { name: name ?? t("a program without a name") });
        const effects = [view.access === "read" ? t("It can only read.") : view.powers.length ? t("extra powers: {scopes}", { scopes: view.powers.join(", ") }) : t("It publishes and changes what you can, without extra powers."),
          t("It ends on {date}. End it earlier with reslope tokens revoke.", { date: when(expiresAt) })];
        if (!dryRun) {
          await confirm([title + "?", ...effects]);
          await save(() => c.approveDevice(code, scopes) as Promise<{ ok?: true }>, { need: ["ok"], ...look(next("tokens list")) });
        }
        emit({ ...view, approved: !dryRun, dryRun }, () => say([...dryRun ? [t("Nothing was sent. This would happen:")] : [], title, ...effects]));
      }, "sign-ins");
    });

  const apps = program.command("apps").description(t("The apps that are connected to my account: list, approve and disconnect them"));
  reads(apps.command("list")).description(t("Show connected apps, what each may do, since when, and its last use")).addHelpText("after", allow)
    .action(() => asAdmin(async c => {
      const { connections: rows } = await c.apps();
      emit({ apps: rows.map(appView) }, () => {
        say([count(rows.length, "{n} connected app", "{n} connected apps")]);
        rows.forEach(row => io.out(appText(row)));
      });
    }, "sign-ins"));
  approving(apps.command("approve").description(t("Allow or decline an app that asks to connect to my account")).argument("<url>", t("the /oauth/authorize address that the app opened")))
    .option("--decline", t("refuse the app"))
    .addHelpText("after", [allow, mine, t("It prints the address that takes the answer back to the app. Open it to finish, and keep it to yourself: it holds a code that works once. The connection ends no later than your extra powers. An app that asks for a full browser session can only be allowed in the browser.")].join(" "))
    .action(async (address: string, { dryRun, yes, decline }: Flags & { decline?: true }) => {
      const confirm = confirmation(yes ?? dryRun ?? decline);
      await asAdmin(async c => {
        const url = URL.parse(address);
        if (!url || url.origin + url.pathname !== c.baseUrl + "/oauth/authorize") usage(t("Name the whole address that the app opened. It starts with {address}", { address: c.baseUrl + "/oauth/authorize" }));
        await approvals(c);
        await empowered(c);
        const asked = await c.appRequest(url.searchParams);
        if (asked.kind !== "consent") throw new CliError(asked.kind === "invalid" ? oneLine(asked.title + ": " + asked.message) : asked.kind === "login" ? "Sign in with a personal account"
          : t("The app asked in a way that the server refuses: {reason}", { reason: oneLine(URL.parse(asked.location)?.searchParams.get("error_description") ?? "-") }), EXIT.failed, { code: "app_refused" });
        const { clientName: name, clientHost: host, returnHost, scopes } = asked, app = { name, host, returnHost, scopes };
        const title = t(decline ? "Decline {name}" : "Connect {name} to your account", { name });
        const effects = [host ? t("Its description comes from {host}.", { host }) : t("It chose its name itself."), t("The answer goes to {host}.", { host: returnHost }), t("It asks for: {scopes}", { scopes: scopes.join(", ") })];
        if (dryRun) return emit({ app, decision: null, location: null, dryRun }, () => say([t("Nothing was sent. This would happen:"), title, ...effects]));
        if (!decline) await confirm([title + "?", ...effects]);
        const { location } = await save(() => c.decideApp(asked.requestId, decline ? "decline" : "allow"), { need: ["location"], ...look(next("apps list")) });
        emit({ app, decision: decline ? "decline" : "allow", location }, () => {
          say([title, ...effects, t("Open this address to finish:")]);
          io.out(location!);
        });
      }, "sign-ins");
    });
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
        await empowered(c);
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
