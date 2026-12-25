import { readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { format } from "node:util";
import { Argument, Command, CommanderError, InvalidArgumentError, Option } from "commander";
import { z } from "zod";
import { accounts, dropPowers, loginServer, removeAccount, sameAddress, select, signOut, storedProof, takeOver, useAccount,
  type Selection } from "./accounts.js";
import { administration } from "./admin.js";
import { checkAnonymous, claiming, made, proofFor, published, refusedWithout } from "./anonymous.js";
import { quote, range, reads } from "./arguments.js";
import { accessLevels } from "./audience.js";
import { lifecycleChangeSchema, type ArtifactStatus } from "./artifact-status.js";
import { ApiError, PackageError, refusedToken, ReslopeClient, type AccessLevel, type ViewerAccess, type CapabilityDeclaration, type CommentPolicy, type CommentSettings, type CreatedSite,
  type LinkMode, type Me, type ShareLink, type SharePolicy, type SiteRow, type VersionResult } from "./client.js";
import type { DataFilter, DataPage, DataReadLevel } from "./data-contract.js";
import { copying, exportWithData, identifier, setDataCopy, transferring } from "./copy-transfer.js";
import { importData, parseImport, parseJson } from "./data-import.js";
import { dataWriting, documentArgument } from "./data-write.js";
import { when } from "./admin-shared.js";
import { filteredFind, filterOptions, type Filters } from "./find-filters.js";
import { commentReading } from "./comments-read.js";
import { commentWriting } from "./comments-write.js";
import { jsonText, oneLine, t } from "./i18n.js";
import { baseline, changesIn, digests, inPlace, localFiles, packagePaths, pushTarget, readLink, replaceFiles, sentFiles, unpack, unzip, writeLink,
  type Changes, type Link } from "./link.js";
import { helping } from "./help.js";
import { deleting, filing } from "./library.js";
import { linkRights, missing, readingLinks, unlock, wordsOf, type Opened } from "./read-link.js";
import { asking, loginStart, loginWait } from "./login.js";
import { notifying } from "./notifications.js";
import { peopleAndRoles } from "./people-roles.js";
import { advice, answer, CliError, describe, EXIT, input, usage } from "./outcome.js";
import { allowPowers, empower, ending, parsePowers, powerList, powersLine, type Power } from "./powers.js";
import { serverInfo } from "./server-info.js";
import { settingUp } from "./setup.js";
import { signIns } from "./sign-ins.js";
import { opening, readable, saveOriginal, savePicture } from "./saved-files.js";
import { uploading } from "./uploads.js";
import { authorText, comparing, withAuthor } from "./versions.js";
import { cardOf, filingOptions, prepareFiling, readFiling, type FilingFlags } from "./publish-filing.js";
import { mb, publishHtml, publishPath, UnknownOutcomeError, updateFromPath, type PublishOptions, type UpdateOptions } from "./publish.js";
import { findRequestSchema, patchRequestSchema, renderRetrievalCliCall, type GrepRequest, type PatchEdit, type RetrievalCall } from "./retrieval-contract.js";
import { assertPeopleFit, linkLine, linkView, moreAccess, newPasscode, passcodeOptions, personName, planLink, writePasscode, type LinkRequest, type PasscodePlace } from "./share-links.js";

export interface Io {
  out(line: string): void;
  err(line: string): void;
  stdin(): Promise<string>;
  openUrl?(url: string): Promise<void>;
  /** Only where a person can answer. The end of the input counts as an empty answer. */
  ask?(question: string): Promise<string>;
}
type Factory = (baseUrl: string, token: string | null) => ReslopeClient;
const terminal: Io = {
  out(line) { process.stdout.write(line + "\n"); },
  err(line) { process.stderr.write(line + "\n"); },
  async stdin() {
    process.stdin.setEncoding("utf8");
    let input = "";
    for await (const part of process.stdin) input += part;
    return input;
  },
  async openUrl(url) {
    const target = URL.parse(url);
    if (!target || !["https:", "http:"].includes(target.protocol)) return;
    const open = process.platform === "win32" ? "rundll32" : process.platform === "darwin" ? "open" : "xdg-open";
    const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", target.href] : [target.href];
    spawn(open, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
  },
  ...process.stdin.isTTY && process.stderr.isTTY && { ask(question) {
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    return new Promise<string>(resolve => { prompt.once("close", () => resolve("")).question(question, resolve); }).finally(() => prompt.close());
  } },
};
const version = String(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
const marker = "\u0000slug:";
/** Without the marks, and without a value that is joined to an option that does not exist: it could be a passcode. */
const plain = (text: string) => text.replaceAll(marker, "").replace(/(unknown option '--[^'=]+)=[^]*?'(?=\n|$)/, "$1'");
/** Marks a slug that starts with a dash, and a value like an option that is joined to its own: --reason=--dry-run. */
export function protectDashSlugs(args: string[]) {
  let options = true;
  return args.map(arg => {
    if (arg === "--") options = false;
    if (options && /^--[^=]+=--?[A-Za-z]/.test(arg)) return arg.replace("=", "=" + marker);
    return options && /^-(?![fhlnopstv])[A-Za-z0-9_][A-Za-z0-9_-]{10}$/.test(arg) ? marker + arg : arg;
  });
}
function restore(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(restore);
  return typeof value === "string" && value.startsWith(marker) ? value.substring(marker.length) : value;
}

function statusLabel(status?: ArtifactStatus) {
  if (!status) return "";
  const { lifecycle, official, draft, selected } = status;
  if (lifecycle.state === "retired") return t("Retired");
  if (lifecycle.state === "superseded") return lifecycle.replacement ? t("Superseded by {slug}", { slug: lifecycle.replacement.slug }) : t("Superseded");
  if (draft) return t("Draft");
  if (!official) return "";
  return t(selected && selected.role !== "official" ? "Official reference is v{n}" : "Official v{n}", { n: official.number });
}

function parseVisibility(value: string) {
  if (accessLevels.includes(value as AccessLevel)) return value as AccessLevel;
  throw new InvalidArgumentError(t("visibility must be private, team, unlisted or public"));
}
function parsePolicy(value: string) {
  if (["none", "false", "off"].includes(value)) return false;
  if (value === "email") return "people";
  if (["public", "login", "people", "passcode"].includes(value)) return value as SharePolicy;
  throw new InvalidArgumentError(t("policy must be one of public, login, people, email, passcode or none"));
}
function parseMode(value: string) {
  if (["view", "comment", "edit"].includes(value)) return value as LinkMode;
  throw new InvalidArgumentError(t("mode must be view, comment or edit"));
}
/** Collects the addresses of an option that can name several people. */
function parseEmail(value: string, previous: string[] = []) {
  const email = value.trim().toLowerCase();
  if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [...previous, email];
  throw new InvalidArgumentError(t("expected an email address"));
}
/** The same for people who can also be named by user ID. */
const parsePerson = (value: string, previous: string[] = []) => value.includes("@") ? parseEmail(value, previous) : [...previous, value.trim()];
const resultLimit = range(200, "limit must be an integer from 1 to 200");
const pageLimit = range(100, "limit must be 1-100");
const capabilityOption = t("version capability declaration as a JSON file; omit to inherit, use {} to clear");

function session(place: Io, make: Factory, argv: string[]) {
  const opened: Opened = {};
  /** Also when the server repeats the token of a link, or the proof that `claim` sends. */
  const hidden = (line: string) => {
    const shown = [opened.token, opened.claimed].reduce<string>((text, secret) => secret ? text.replaceAll(secret, "[redacted]") : text, line);
    return used?.anonymous ? used.redact(shown) : shown;
  };
  const io: Io = { ...place, out: line => place.out(hidden(line)), err: line => place.err(hidden(line)), ask: place.ask && (question => place.ask!(hidden(question))) };
  const end = argv.indexOf("--"), asked = argv.slice(0, end < 0 ? undefined : end).includes("--json");
  const program = new Command("reslope")
    .version(version, "-v, --version", t("print the CLI version"))
    .description(t("Manage your remote artifact library of pages, reports, charts and documents: find previous work, read it, publish updates and share links."))
    .option("--base <url>", t("Reslope base URL (or RESLOPE_URL / the stored config)"))
    .option("--account <name>", t("act as this connection for one call (names: reslope accounts)"))
    .option("--anonymous", t("work without an account, also if you are signed in; the proof of what you publish stays on this computer"))
    .option("--tenant <id>", t("destination tenant (or RESLOPE_TENANT)"))
    .option("--share-token <token>", t("share context (or RESLOPE_SHARE_TOKEN)"))
    .option("--json", t("machine-readable output"))
    .configureOutput({ writeOut: (s) => { if (reportsJson()) printed += s; else io.out(s.replace(/\n$/, "")); }, writeErr: (s) => { if (!reportsJson()) io.err(plain(s.replace(/\n$/, ""))); } })
    .exitOverride()
    .addHelpText("after", `
Common tasks:
  reslope login --base https://your-server
  reslope accounts                          # my connections; --account NAME uses one once
  reslope find                              # my published artifacts
  reslope find quarterly report             # mixed results, labeled by relationship
  reslope find --public                     # explicitly browse the public catalog
  reslope find --folder FOLDER_ID           # my library by folder, kind, pin or access: find --help
  reslope folders list                      # my folder IDs and names
  reslope set SLUG SLUG --folder FOLDER_ID    # file one or several artifacts
  reslope pins add YOUR_SLUG                 # keep it at the top of my library
  reslope read YOUR_SLUG                     # read a report
  reslope push dist/                         # publish a folder; push again for a new version
  reslope publish report.html --tag type:report --folder FOLDER_ID    # publish and file it at once
  reslope publish page.html --anonymous      # without an account; find --anonymous lists it
  reslope claim --all                        # after signing in: put it into the account
  reslope pull YOUR_SLUG                     # download into a linked folder
  reslope status                             # compare a linked folder with the server
  reslope update YOUR_SLUG --title "Report"  # rename only
  reslope comments list YOUR_SLUG --json     # read feedback before revising
  reslope comments policy YOUR_SLUG off      # who may comment: off, login or members
  reslope views YOUR_SLUG                    # who opened it, and how often
  reslope access people YOUR_SLUG            # who has a role on it; access grant and revoke change that
  reslope info YOUR_SLUG                     # version and file names
  reslope info ADDRESS                       # what a link opens and allows, or what is missing
  reslope open YOUR_SLUG                     # in the browser; --print only shows the address
  reslope versions diff YOUR_SLUG            # what the newest version changed
  reslope versions wait YOUR_SLUG            # until there is a new version
  reslope uploads list                       # my uploads: open, submitted, and what failed
  reslope data ls YOUR_SLUG                  # ${t("visible shared data collections")}
  reslope admin status                       # run the server: state, accounts, artifacts, settings
  reslope workspace list                     # workspaces, their members and roles
  reslope setup agent                        # the instructions for an agent as files, and what is there

Use --json for agents/scripts and <command> --help for options. reslope help --json lists every command as data.
For MCP, connect to https://your-server/mcp directly, or run "reslope mcp" for a local stdio server.`);
  let selection: Selection | undefined, unselected: unknown, running: Command | undefined;
  let used: ReslopeClient | undefined, visiting = false;
  /** Help or version, held back for --json. */
  let printed = "";
  /** `command` is its words. */
  async function choose({ command = "", folder: linked, ...rest }: { folder?: string; stored?: boolean; command?: string } = {}) {
    // Like RESLOPE_TOKEN: a share token or a passcode was given for the server of this call, so a folder cannot send it to another one.
    const request = { ...rest, folder: context().shareToken || opened.file !== undefined ? undefined : linked };
    selection = unselected = undefined;
    // Kept for base(), so that a command reports wrong usage first.
    try { selection = empower(command, await select({ ...request, account: program.opts().account, base: program.opts().base, anonymous: anonymous() })); }
    catch (error) { unselected = error; }
  }
  const anonymous = () => !!program.opts().anonymous;
  program.hook("preAction", async (_, action) => {
    // It needs no server and no sign-in, so nothing that is stored here can stop it.
    if (wordsOf(action) === "help") return;
    running = action;
    action.processedArgs = action.processedArgs.map(restore);
    for (const cmd of [action, program]) {
      for (const [name, value] of Object.entries(cmd.opts())) {
        const unwrapped = restore(value);
        if (unwrapped !== value) cmd.setOptionValue(name, unwrapped);
      }
    }
    const name = action.name();
    const command = wordsOf(action);
    // The parser gives an option of a group to the group, wherever it stands, and no command in the group reads it there.
    for (let group = action.parent; group && group !== program; group = group.parent) for (const option of group.options) if (group.getOptionValue(option.attributeName()) !== undefined)
      usage(t("{flag} does nothing with {command}, so nothing was sent. It is for one artifact: reslope {group} SLUG {flag} VALUE, for example --viewers view", { flag: option.long!, command, group: group.name() }));
    if (anonymous()) checkAnonymous(command, action, program.opts());
    await takeOver();
    if (name !== "login" && name !== "accounts" && action.parent?.name() !== "accounts") await choose({ stored: name === "logout", command });
  });
  const json = () => !!program.opts().json;
  /** Also when the arguments could not be read to the end. */
  const reportsJson = () => json() || asked;
  const context = () => ({
    tenantId: anonymous() ? undefined : program.opts().tenant ?? process.env.RESLOPE_TENANT,
    // An address says itself which link it is.
    shareToken: opened.token ?? (opened.link ? undefined : program.opts().shareToken ?? process.env.RESLOPE_SHARE_TOKEN),
    passcode: opened.passcode, proof: opened.proof,
  });
  function noServer(): never {
    throw new CliError("No base URL: pass --base https://your-reslope, set RESLOPE_URL, or run `reslope login --base <url>` once", EXIT.usage, { code: "no_server" });
  }
  function current() {
    if (unselected) throw unselected;
    return selection ?? noServer();
  }
  const base = () => current().baseUrl;
  /** `visitor`: the server may answer the same without a token, so success does not prove that it took this one. */
  function client(required = true, visitor = !required) {
    const { baseUrl: url, token } = current();
    if (required && !token && !anonymous()) throw new CliError("This CLI has no personal credential: run `reslope login` (or set RESLOPE_TOKEN). Browser sign-in does not authenticate the CLI.", EXIT.signIn);
    visiting = visitor;
    return used = make(url, token).setContext({ ...context(), ...anonymous() && { anonymous: proofFor(url) } });
  }
  const out = (line: string) => io.out(t(line));
  const err = (line: string) => io.err(t(line));
  function emit<T>(result: T, human: (result: T) => void) {
    if (json()) io.out(jsonText(result, 2));
    else human(result);
  }
  /** For a change that cannot be taken back. Stops before anything is read when nobody can answer; then asks, with what was found. */
  function confirmation(yes?: boolean) {
    const ask = json() ? undefined : io.ask;
    if (!yes && !ask) usage("This needs a confirmation: add --yes, or look first with --dry-run");
    return async (question: string[]) => {
      if (yes || /^y(es)?$/i.test((await ask!([...question.map(line => oneLine(line)), t("Type yes to go on: ")].join("\n"))).trim())) return;
      throw new CliError("Nothing was changed.", EXIT.failed, { code: "cancelled" });
    };
  }
  const source = (file: string) => file === "-" ? io.stdin() : readFile(file, "utf8");
  const tenant = () => { const { tenantId } = context(); return tenantId ? ["--tenant=" + quote(tenantId)] : []; };
  /** A follow-up command. It names its server, account and tenant, or that it needs no account, so it reaches the same ones whatever is current by then. */
  function next(command: string, ...operands: string[]) {
    const { connection, baseUrl } = current();
    return ["reslope", connection ? "--account=" + quote(connection.name) : "--base=" + quote(baseUrl), ...anonymous() && !/^claim\b/.test(command) ? ["--anonymous"] : [], ...tenant(),
      command, ...operands.some(word => word.startsWith("-")) ? ["--"] : [], ...operands.map(quote)].join(" ");
  }
  /** A follow-up that writes: for the text, and for `next` unless it needs the RESLOPE_TOKEN of this call. */
  function repair(command: string, ...operands: string[]) {
    const line = next(command, ...operands);
    return process.env.RESLOPE_TOKEN && !anonymous() ? { line: t("{line} (with the same RESLOPE_TOKEN)", { line }) } : { line, next: line };
  }
  /** The command for the next page. */
  const page = (call: RetrievalCall, flags: { filesWithMatches?: boolean } = {}) =>
    next(renderRetrievalCliCall(call, { ...flags, json: json() }).replace(/^reslope /, ""));
  /** A share token is a secret, so a follow-up command cannot contain it. The passcode is not stored. */
  const shareNotice = () => [
    ...(opened.token ?? program.opts().shareToken ?? process.env.RESLOPE_SHARE_TOKEN) === process.env.RESLOPE_SHARE_TOKEN ? [] : [t("That command needs the share token too: set RESLOPE_SHARE_TOKEN to it first.")],
    ...opened.proof ? [t("It needs the passcode again: add --passcode-file.")] : [],
  ].join(" ") || undefined;
  const login = () => ["reslope login --base", quote(current().baseUrl), ...tenant()].join(" ");
  /** Signing in does not help while RESLOPE_TOKEN is set. */
  const signIn = () => process.env.RESLOPE_TOKEN || !selection ? undefined : login();
  /** Asks the server once whether it accepts the token that this call used. The code is null when it does. */
  async function verdict() {
    const code = await used?.refusal();
    if (code === undefined) return;
    const values = { base: used!.baseUrl, login: login() }, stored = !process.env.RESLOPE_TOKEN;
    if (code === null) return { code, notice: stored
      ? t("{base} accepts the stored token, but this command needs a personal sign-in: {login}", values)
      : t("{base} accepts the token in RESLOPE_TOKEN, but this command needs a personal sign-in. Unset RESLOPE_TOKEN and run {login}", values) };
    return { code, notice: stored
      ? t("{base} does not accept the stored token and answers as to a visitor. Sign in again: {login}", values)
      : t("{base} does not accept the token in RESLOPE_TOKEN and answers as to a visitor. Replace RESLOPE_TOKEN or unset it.", values) };
  }
  /** What to run after a conflict, or when nobody knows what happened: it shows the state that won. */
  function lookAfter(error: unknown) {
    if (error instanceof UnknownOutcomeError || answer(error)?.code === "operation_expired") return next("find");
    const conflict = answer(error), argument = (name: string): string | undefined => {
      const words = [running?.processedArgs[running.registeredArguments.findIndex(row => row.name() === name)]].flat();
      return words.length === 1 ? words[0] : undefined;
    };
    const slug = argument("slug"), path = argument("path");
    if (conflict?.status !== 409 || slug === undefined) return;
    if (conflict.currentVersionId) return next("info", slug);
    if (conflict.code?.startsWith("share_")) return next("access links list", slug);
    if (conflict.currentDataVersion !== undefined && path !== undefined) return next("data get", slug, path);
  }
  /** The command the arguments name, also when they are not valid. */
  function named() {
    const words: string[] = [];
    let command: Command = program;
    for (const word of argv) {
      const found = command.commands.find(row => row.name() === word);
      if (found) { command = found; words.push(word); }
    }
    return { command, help: ["reslope", ...words, "--help"].join(" ") };
  }
  async function succeeded() {
    const token = visiting ? await verdict() : undefined;
    if (token?.code) io.err(token.notice);
    if (opened.notice) io.err(opened.notice);
    return 0;
  }
  async function failed(first: unknown) {
    const error = running ? await missing(first, used, wordsOf(running), { opened, context }) : first;
    const commander = error instanceof CommanderError, reason = commander && error.code;
    if (commander && error.exitCode === 0) {
      if (printed) io.out(reason === "commander.version" ? printed.trimEnd() : JSON.stringify({ help: printed }));
      return 0;
    }
    let { exit, code, message, next, denied, told } = describe(error);
    message = plain(message);
    if (message && opened.notice) message += "\n" + opened.notice;
    if (commander) {
      [exit, code] = [EXIT.usage, "usage"];
      // Commander has printed its own message, unless --json keeps it for the error below.
      told = true;
      if (reason === "commander.help") {
        const names = program.createHelp().visibleCommands(named().command).map(row => row.name()).filter(name => name !== "help");
        message = t("Choose a command: {names}", { names: names.join(", ") });
      }
      const slug = reason === "commander.unknownOption" && message.match(/unknown option '(-[^-'][^']*)'/)?.[1];
      if (slug) {
        const hint = t("If {slug} is a slug, put -- before it, e.g. reslope info -- {slug}", { slug });
        message += "\n" + hint;
        if (!reportsJson()) io.err(hint);
      }
    }
    const token = denied ? await verdict() : undefined;
    // An accepted token explains only a 401.
    if (token && (token.code || exit === EXIT.signIn)) {
      [exit, code] = token.code ? [EXIT.signIn, token.code] : [EXIT.failed, "personal_sign_in_required"];
      message += "\n" + token.notice;
    }
    if (denied && used?.anonymous && code !== "account_required") message += "\n" + refusedWithout(used);
    // With a token that has ended, no other command would help first.
    if (exit === EXIT.signIn && (next === undefined || token?.code)) next = signIn();
    if (code === "usage") next ??= named().help;
    const look = next === undefined ? lookAfter(error) : undefined;
    if (look || next && [EXIT.failed, EXIT.changed].includes(exit as 1) && (opened.token || opened.proof)) {
      next = look ?? next;
      message = [message, shareNotice()].filter(Boolean).join("\n");
    }
    if (!message) await succeeded(); // grep without a match.
    else if (reportsJson()) io.err(jsonText({ error: { code, message, next: next ?? undefined } }));
    else if (!told) for (const line of message.split("\n")) io.err(oneLine(line));
    return exit;
  }
  const chosen = () => ({ selection, unselected });
  return { io, program, opened, out, err, json, context, anonymous, base, client, emit, source, next, repair, login, page, shareNotice, choose, chosen, make, noServer, confirmation, succeeded, failed };
}
export type Session = ReturnType<typeof session>;

/** The limits that matter to a person. The server also sends what it supports. */
function limitsView({ uploadLimits: files, dataLimits: data }: Me) {
  return {
    uploadLimits: files ? { maxBytes: files.maxBytes, maxFileBytes: files.maxFileBytes, maxFiles: files.maxFiles, archiveMaxBytes: files.archiveMaxBytes ?? null } : null,
    dataLimits: data ? { maxBytes: data.maxBytes, maxDocs: data.maxDocs, keepGenerations: data.keepGenerations } : null,
  };
}
const tokenPowers = ({ token }: Me) => token?.scopes?.length && token.expiresAt ? { scopes: token.scopes, expiresAt: token.expiresAt } : null;
function limitLines({ uploadLimits: files, dataLimits: data }: ReturnType<typeof limitsView>) {
  return [
    ...files ? [t("upload limits: {total} in {count} files, {file} for one file", { total: mb(files.maxBytes), count: files.maxFiles, file: mb(files.maxFileBytes) })
      + (files.archiveMaxBytes ? t(", {archive} for an archive as it is sent", { archive: mb(files.archiveMaxBytes) }) : "")] : [],
    ...data ? [t("data limits for each artifact: {total} in {count} documents", { total: mb(data.maxBytes), count: data.maxDocs })] : [],
  ];
}

function identity(session: Session) {
  const { program, base, client, choose, chosen, context, make, noServer, io, out, err, emit, json } = session;
  program.command("login")
    .description(t("Sign in once on this machine (device authorisation in the browser); stores the publish token"))
    .option("--no-open", t("do not try to open the browser"))
    .option("--allow <powers>", t("add powers for 30 days to the sign-in you have, with commas or repeated: admin, workspaces, sign-ins"), parsePowers)
    .addHelpText("after", t("--allow keeps a second token beside the everyday one, and only the commands that need it use it. A person has to approve it in the browser. The powers: {list}. If you have powers already, you are asked for them and the new ones together, so none is lost. End them with reslope logout --powers.", { list: powerList() }))
    .action(async ({ open, allow }: { open: boolean; allow?: Power[] }) => {
      const ask = asking(session, open);
      if (allow) {
        await choose({ stored: true });
        return allowPowers(session, allow, ask);
      }
      const { account, base: flag } = program.opts();
      const c = make(await loginServer(account, flag) ?? noServer(), null).setContext(context()), start = await ask(c);
      const identify = async (token: string) => (await make(c.baseUrl, token).setContext(context()).me()).user?.id;
      const { result: { email, connection }, gone } = await ending(session, gone => loginWait(c, start, { onPoll: () => err("."), identify, gone }));
      if (gone.length) err("The extra powers of this connection are removed: they were not approved by this account, or the server did not say which account this is.");
      emit({ signedIn: true, email, baseUrl: c.baseUrl, connection }, () => {
        out(t("Current connection: {name}", { name: oneLine(connection) }));
        out(`Signed in as ${oneLine(email ?? "(unknown email)")} on ${c.baseUrl}. Token stored.`);
      });
    });
  program.command("logout").description(t("Forget the stored tokens for this server, and end them there"))
    .option("--powers", t("end only the extra powers from login --allow, and stay signed in"))
    .addHelpText("after", t("If the server cannot be reached or is too old, the tokens are only forgotten here. Then endedOnServer is false, and the exit code is still 0. A token in RESLOPE_TOKEN stays as it is."))
    .action(async ({ powers }: { powers?: true }) => {
      const url = base(), { connection } = chosen().selection!;
      const { result, gone, endedOnServer } = await ending(session, gone => signOut(gone, url, connection?.id, powers)), removed = result && (!powers || gone.length > 0);
      let withoutAccount = false;
      // One that cannot be read is there all the same.
      if (!powers) try { withoutAccount = storedProof(url) !== null; } catch { withoutAccount = true; }
      emit({ ...powers ? { powers: null } : { signedIn: false }, endedOnServer, ...!removed && { removed }, ...withoutAccount && { withoutAccount } }, () => {
        out(powers ? removed ? "Extra powers removed." : "No extra powers are stored for this connection." : removed ? "Token removed." : "No token is stored for this address.");
        if (withoutAccount) out("The proof of what you published without an account stays on this computer. See it with reslope find --anonymous.");
      });
    });
  reads(program.command("whoami")).description(t("Check the connected account and server; credentials are already stored after login"))
    .action(async () => {
      const c = client(false, false), baseUrl = c.baseUrl, { connection, powers: stored } = chosen().selection!;
      let powers: ReturnType<typeof tokenPowers> = null;
      /** What the server says about the second token. */
      async function livePowers(id: string, token: string) {
        try { return tokenPowers(await make(baseUrl, token).me()); }
        catch (error) {
          if (!(error instanceof ApiError && error.status === 401)) throw error;
          if (error.code?.startsWith("token_")) await dropPowers(id, token).catch(() => {});
          return null;
        }
      }
      let user: Me["user"] = null, operator = false, tokenStatus = "none", refused: string | null | undefined;
      let limits: ReturnType<typeof limitsView> = { uploadLimits: null, dataLimits: null };
      if (c.authenticated) {
        try {
          const me = await c.me();
          ({ user, operator = false } = me);
          refused = refusedToken(me);
          limits = limitsView(me);
          powers = tokenPowers(me);
          tokenStatus = user ? "ok" : operator ? "operator" : "unidentified";
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 401)) throw e;
          tokenStatus = refused = e.code ?? "token_rejected";
        }
      }
      if (stored) powers = await livePowers(connection!.id, stored.token);
      const listed = connection && { connection: connection.name, current: connection.current };
      function standing() {
        if (user) return "signed in as " + oneLine(user.email ?? user.id);
        if (operator) return "operator credential: connected, but no personal account or folder library";
        if (refused && (process.env.RESLOPE_TOKEN || refused !== "token_unknown")) {
          const why = { token_revoked: "was revoked", token_expired: "has expired", token_unknown: "is not known to this server" }[refused] ?? "is not accepted by this server";
          return process.env.RESLOPE_TOKEN ? `the token in RESLOPE_TOKEN ${why}: replace it or unset RESLOPE_TOKEN` : `the stored token ${why}: run \`reslope login\` again`;
        }
        if (refused) return `the stored token is not known to this server (it was issued by another deployment): run \`reslope login --base ${baseUrl}\``;
        return c.authenticated ? "no personal account identified; older servers may not identify operator credentials" : "this CLI is not signed in; browser sign-in is separate";
      }
      emit({ baseUrl, ...listed, user, email: user?.email ?? null, operator, tokenStatus, powers, ...limits }, () => {
        out("base: " + baseUrl);
        if (connection) out("connection: " + oneLine(connection.name) + (connection.current ? " (current)" : ""));
        out(standing());
        if (powers) out(powersLine(powers));
        limitLines(limits).forEach(out);
      });
      if (refused) throw new CliError(standing(), EXIT.signIn, { code: refused, told: true });
    });
}

function connections(session: Session) {
  const { program, emit, out } = session;
  const group = program.command("accounts").description(t("List, switch and remove connections: one account on one server each"));
  reads(group.command("list", { isDefault: true })).description(t("Show connections; * marks the current one"))
    .action(async () => emit({ accounts: await accounts() }, result => {
      if (!result.accounts.length) out("No connections yet: run reslope login --base <url>");
      for (const row of result.accounts) out(oneLine([(row.current ? "* " : "  ") + row.name, row.email ?? t("(unknown account)"),
        row.baseUrl, ...row.signedIn ? [] : [t("(signed out)")], ...row.powers ? [powersLine(row.powers)] : []].join("  ")));
    }));
  group.command("use").description(t("Make a connection current for later calls")).argument("<name>")
    .action(async (name: string) => emit(await useAccount(name), row =>
      out(oneLine(t("Current connection: {name}", { name: row.name }) + "  " + row.baseUrl))));
  group.command("remove").description(t("Remove a connection, and end its tokens on the server")).argument("<name>")
    .action(async (name: string) => {
      const { result: removed, endedOnServer } = await ending(session, gone => removeAccount(name, gone));
      emit({ ...removed, endedOnServer }, result => {
        out(t("Removed {name}.", { name: oneLine(result.removed) }));
        if (result.current) out(t("Current connection: {name}", { name: oneLine(result.current) }));
      });
    });
}

async function capabilities(file?: string) {
  if (file === undefined) return;
  const raw = await readFile(file, "utf8").catch(() => "");
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { return usage("--capabilities requires a readable JSON object file"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) usage("--capabilities requires a JSON object");
  return value as CapabilityDeclaration;
}

function guidance(c: ReslopeClient, result: CreatedSite | VersionResult) {
  const { capabilities, capabilityWarnings, dataNextSteps, liveNextSteps: live } = result;
  const liveNextSteps = live?.setupUrl ? { ...live, setupUrl: c.absolute(live.setupUrl) } : live;
  return { capabilities, capabilityWarnings, dataNextSteps, liveNextSteps };
}

function report(s: Session, { capabilityWarnings, dataNextSteps, liveNextSteps }: ReturnType<typeof guidance>) {
  if (s.json()) return;
  for (const w of capabilityWarnings ?? []) {
    const path = [w.capability, w.option].filter(k => k !== undefined).map(k => JSON.stringify(k)).join(".");
    s.err(w.message ?? `warning: ${w.code} ${path}`);
  }
  for (const step of dataNextSteps ?? []) s.err(`${step.message}\n  ${step.tool} ${JSON.stringify(step.arguments)}`);
  if (!liveNextSteps) return;
  s.err(liveNextSteps.message);
  if (liveNextSteps.setupUrl) s.err("  " + liveNextSteps.setupUrl);
  for (const connector of liveNextSteps.connectors ?? []) {
    s.err(`  ${connector.name} (${connector.host}): ${connector.state === "needs_key" ? t("Needs a key") : t("Needs approval")}`);
  }
}

type PublicationFlags = Omit<PublishOptions & UpdateOptions, "capabilities"> & { capabilities?: string };
async function details(c: ReslopeClient, site: CreatedSite | VersionResult, opts: PublicationFlags) {
  if (opts.visibility) return { description: site.description, descriptionError: site.descriptionError };
  if (opts.description === undefined) return {};
  try { return { description: (await c.setSiteDescription(site.slug, opts.description)).description }; }
  catch (error) { return { descriptionError: (error as Error).message }; }
}
type Unsaved = { description?: string; share?: string; updated?: boolean };
/** The error for a publication that was saved with something missing. */
function partial({ next: follow, repair }: Session, site: CreatedSite | VersionResult, flags: Pick<PublicationFlags, "visibility" | "description" | "share">, { description, share, updated }: Unsaved) {
  if (flags.visibility) {
    const failures = [];
    if (description) failures.push("description: " + description);
    if (site.visibilityError) failures.push("main-link access: " + site.visibilityError);
    if (site.unconfirmed?.length) {
      // Only "info" shows the description.
      const look = follow(site.access === flags.visibility ? "info" : "access", site.slug), what = [...failures, ...site.unconfirmed].join("; ");
      return new CliError(t("The content was saved, but {what}. Look before you change anything: {look}", { what, look }), EXIT.partly, { next: look });
    }
    if (failures.length) return new CliError(`The content was saved but some changes failed (${failures.join(", ")}). Rerun the same command with the same files and operation key to retry.`, EXIT.partly);
  }
  if (share) {
    // Without the policy the new link would be public.
    const { line, next } = repair(`access links create --policy ${flags.share}`, site.slug);
    return new CliError(`The site was created but the share link was not: ${share}. Create one with: ${line}`, EXIT.partly, { next });
  }
  if (description) {
    const action = updated ? "The new version was saved but the description was not" : "The site was created but its description was not saved";
    const { line, next } = repair("set --description=" + quote(flags.description ?? ""), site.slug);
    return new CliError(`${action}: ${description}. Set it with: ${line}`, EXIT.partly, { next });
  }
}

function publishing(s: Session) {
  const { program, emit, client, out, err, json, io, next, repair } = s;
  const options = async (flags: PublicationFlags) => ({
    ...flags, capabilities: await capabilities(flags.capabilities), onProgress: json() ? undefined : err,
  });
  filingOptions(program.command("publish")
    .option("--operation-key <key>", t("publication identity; reuse to recover, change to publish another copy"))
    .option("--official", t("designate the uploaded version as the only official version"))
    .option("--draft", t("Mark as Draft"))
    .option("--capabilities <file>", capabilityOption)
    .description(t("Publish a file (.html / pdf / pptx / docx / .zip), a directory, or HTML from stdin (`-`) as a new site. For prototypes, reports and galleries, include a key visual as root preview.png or static preview.html, or set it with reslope preview after publishing."))
    .argument("<path>", t("file, directory, or - for stdin"))
    .option("-t, --title <title>", t("site title"))
    .option("--description <text>", t("one-line description, up to 200 characters"))
    .option("--visibility <state>", t("request main-link access with publication (private, team, unlisted or public)"), parseVisibility)
    .option("-s, --share <policy>", t("deprecated advanced share: public, login, email, passcode, or none (default); creates an independent discussion"), parsePolicy, false))
    .addHelpText("after", t("Tags, card and folder are checked first, and saved right after the content. If one of them is not saved, the exit code is 5 and the message has a command for each that finishes it. A repeated publication does not replace them: it says what is not as you asked."))
    .action(async (target: string, flags: PublicationFlags & FilingFlags) => {
      if (flags.official && flags.draft) usage("Draft and Official cannot be set together");
      if (flags.visibility && flags.share) usage("--visibility changes main-link access. Create an independent link with reslope share after publishing.");
      const asked = await readFiling(target, flags), c = client(), opts = await options(flags), file = asked && await prepareFiling(s, c, asked, flags.operationKey);
      const result = target === "-" ? await publishHtml(c, await io.stdin(), { ...opts, onProgress: undefined }) : await publishPath(c, target, opts);
      const { site, siteUrl, readerUrl, route, share, shareError } = result;
      const { slug, kind, title, versionId, access, visibilityError, visibility, officialVersionId, officialRevision } = site;
      const description = await details(c, site, flags), filed = await file?.(site, result.replayed);
      const preview = !asked?.card && !result.replayed && kind !== "document" && versionId
        ? await c.sitePreview(slug, versionId).catch(() => undefined) : undefined;
      const args = preview?.previewNextStep?.arguments;
      const previewNextStep = args && {
        message: t("The feed uses an automatic capture. For a new report, prototype or gallery, finish its feed visual before returning the link. Show the key screen, draw the headline chart, or pair comparison frames. A heading and chips alone repeat the listing. Keep automatic capture for an explicit quick upload or when it already shows the chosen subject."),
        command: next(`preview --png "<local-file>" --expected-version ${args.expected_version} --expected-preview-revision ${args.expected_preview_revision}`, args.slug),
      };
      const steps = guidance(c, site), own = await made(s, c, site), opens = own ? own.fields.visibility : visibility;
      const requested = flags.visibility ? { versionId, access, visibilityError } : {};
      emit({ ...description, ...requested, ...steps, officialVersionId, officialRevision, visibility, slug, kind, title,
        siteUrl, readerUrl, share: share ?? null, shareError, route, previewNextStep, ...filed?.fields, ...own?.fields }, () => {
        out(oneLine(`Published ${title} (${kind}, slug ${slug})`));
        out("  site:  " + siteUrl);
        out(`  access: ${requested.access ?? opens ?? "unknown"} (copying does not change access)`);
        if (share) out(`  share: ${link(share)}  ← give this one to readers`);
        [...own?.lines ?? [], ...filed?.lines ?? []].forEach(line => io.out(line));
        if (previewNextStep) out("  " + previewNextStep.message + "\n  " + previewNextStep.command);
        if ("notice" in site && site.notice && !own) err("note: " + site.notice);
      });
      report(s, steps);
      const missing = partial(s, site, flags, { description: description.descriptionError, share: shareError });
      if (missing && filed?.error) throw new CliError(missing.message + "\n" + filed.error.message, EXIT.partly);
      if (missing ?? filed?.error) throw missing ?? filed?.error;
    });
  const states = t("private | team (your organization / company sign-in) | unlisted (link access, not discoverable) | public (discoverable)");
  program.command("visibility", { hidden: true }).description(t("Compatibility alias: use access"))
    .argument("<slug>").argument("[state]", states).action(setAccess);
  program.command("access").description(t("Inspect or change who can open an artifact's main link; change several with access set; manage independent links with access links"))
    .argument("<slug>").argument("[state]", states)
    .option("--viewers <choice>", t("whether signed-in people who can open it may edit: edit, view or inherit (the default)"))
    .addHelpText("after", t("For an artifact outside the workspace of an organization, team means every signed-in person except guests. access set and folders share call these people login, and refuse team without an organization."))
    .action(setAccess);
  async function setAccess(slug: string, state?: AccessLevel, { viewers }: { viewers?: ViewerAccess } = {}) {
      if (state && !accessLevels.includes(state)) usage("state must be private, team, unlisted or public");
      if (viewers && !["edit", "view", "inherit"].includes(viewers)) usage("--viewers must be edit, view or inherit");
      const c = client();
      if (viewers) await c.setViewerAccess(slug, viewers, state);
      emit(state && !viewers ? await c.setVisibility(slug, state) : await c.getVisibility(slug), r => {
        out((r.access ?? r.visibility) + ": " + c.absolute(r.url) + (r.audienceLabel ? " (" + r.audienceLabel + ")" : ""));
        if (r.viewerAccess) out(`Signed-in people who can open it can ${r.viewerAccess.effective}${r.viewerAccess.choice === "inherit" ? " (default)" : ""}.`);
        if (state === "private") out("Independent share links are not revoked.");
      });
  }
  program.command("update")
    .option("--operation-key <key>", t("update identity; reuse to recover, change for a new operation"))
    .option("--official", t("designate the uploaded version as the only official version"))
    .option("--capabilities <file>", capabilityOption)
    .description(t("Replace an artifact's contents, edit its capabilities, or rename it"))
    .argument("<slug>", t("remote artifact identifier")).argument("[path]", t("Replacement local file or directory. Omit for capabilities or metadata edits."))
    .option("-t, --title <title>", t("rename only; cannot be combined with a path"))
    .option("--description <text>", t("set the one-line description; \"\" clears it; creates no version"))
    .option("--expected-version <id>", t("Required for content or capabilities edits. Get the current version ID from info or export."))
    .option("--visibility <state>", t("request main-link access with a content update"), parseVisibility)
    .action(async (slug: string, path: string | undefined, flags: PublicationFlags) => {
      const { expectedVersion, visibility, title, operationKey, description, official } = flags;
      if (!path && flags.capabilities === undefined) {
        if (visibility) usage("--visibility requires a replacement path. To change access alone, use reslope visibility <slug> <state>.");
        if ((!title?.trim() && description === undefined) || expectedVersion || official) usage("Without a path, supply --title and/or --description and omit --expected-version and --official");
        const c = client();
        const renamed = title?.trim() ? await c.rename(slug, title) : undefined;
        let unsaved: unknown;
        const changed = description === undefined ? undefined : await c.setSiteDescription(slug, description).catch((error: unknown) => {
          if (!renamed) throw error;
          unsaved = error;
        });
        emit({ slug, title: renamed?.title, description: changed?.description }, () => {
          if (renamed) out(`Renamed ${slug} to ${renamed.title}`);
          if (changed) out(changed.description ? `Description of ${slug}: ${changed.description}` : "Removed the description of " + slug);
        });
        if (unsaved) {
          const { line, next } = repair("set --description=" + quote(description!), slug);
          throw new CliError(`The title was saved but the description was not: ${(unsaved as Error).message}. Set it with: ${line}`, EXIT.partly, { next });
        }
        return;
      }
      if (!path) {
        if (!expectedVersion || title !== undefined || description !== undefined || visibility || official)
          usage("A capabilities-only update requires --expected-version. Omit the title, description, visibility and official options.");
        const c = client(), declaration = await capabilities(flags.capabilities);
        const send = () => c.setCapabilities(slug, declaration!, expectedVersion);
        const saved = await (operationKey ? c.withOperation(operationKey, send) : send());
        const steps = guidance(c, saved);
        emit({ ...saved, liveNextSteps: steps.liveNextSteps, siteUrl: c.absolute(saved.url) }, () => out(`Updated ${slug} capabilities in version ${saved.versionId}`));
        return report(s, steps);
      }
      if (title !== undefined) usage("Use update with either a path or --title, not both");
      if (!expectedVersion) usage("Content updates require --expected-version from the version you read; use info or export first");
      const c = client(), site = await updateFromPath(c, slug, path, await options(flags));
      const { kind, versionId, officialVersionId, officialRevision } = site;
      const described = await details(c, site, flags), steps = guidance(c, site);
      const requested = visibility ? { visibility: site.visibility, access: site.access, visibilityError: site.visibilityError } : {};
      emit({ ...described, ...requested, ...steps, slug: site.slug, kind, versionId, officialVersionId, officialRevision, siteUrl: c.absolute(site.url) }, () => {
        out(`Updated ${site.slug}: new version ${versionId}`);
        if (requested.access ?? requested.visibility) out("  access: " + (requested.access ?? requested.visibility));
      });
      report(s, steps);
      const missing = partial(s, site, flags, { description: described.descriptionError, updated: true });
      if (missing) throw missing;
    });
}

type LinkState = "same" | "changed-here" | "newer-on-server" | "changed-on-both";

function linking(s: Session) {
  const { io, program, emit, client, base, out, err, json, choose, next, repair } = s;
  function sameServer(dir: string, link: Link) {
    if (!sameAddress(link.base, base())) usage(`${dir} is linked to ${link.base}. Pass --base ${link.base} or pull into a new folder.`);
  }
  async function linked(dir: string) {
    const link = await readLink(dir) ?? usage(t("{dir} is not linked to an artifact. Link it with reslope push {dir}, or download one with reslope pull <slug>.", { dir }));
    await choose({ folder: link.base });
    sameServer(dir, link);
    await unlock(s, link.slug);
    return link;
  }
  /** Compares the folder with its record, and the version it is linked to with the server's. */
  async function standing(c: ReslopeClient, dir: string, link: Link) {
    const { version, kind } = await c.getSite(link.slug), packages = await packagePaths(c, link.kind ?? kind);
    const recorded = await baseline(c, link, packages), changes = changesIn(await localFiles(dir, packages), recorded);
    const here = Object.values(changes).some(paths => paths.length), newer = version.id !== link.versionId;
    const state: LinkState = here ? newer ? "changed-on-both" : "changed-here" : newer ? "newer-on-server" : "same";
    return { state, changes, recorded, currentVersionId: version.id };
  }
  const listed = ({ changed, added, removed }: Changes) => [
    ...changed.map(file => t("  changed  {file}", { file })), ...added.map(file => t("  added    {file}", { file })),
    ...removed.map(file => t("  removed  {file}", { file })),
  ];

  async function updateInPlace(dir: string, takeServer: boolean) {
    const link = await linked(dir), c = client(false), { slug } = link;
    let before: Record<string, string> | undefined;
    if (!takeServer) {
      const { state, changes, recorded, currentVersionId } = await standing(c, dir, link);
      before = recorded;
      if (state === "changed-on-both") throw new CliError([
        t("{slug} has a newer version {id}, and this folder changed too. Nothing was replaced. Changed in this folder:", { slug, id: currentVersionId }),
        ...listed(changes),
        t("Take the server's side and lose these changes: reslope pull --take-server {dir}", { dir }),
        t("Keep this folder's side as the next version: reslope push --expected-version {id} {dir}", { id: currentVersionId, dir }),
      ].join("\n"), EXIT.changed);
      if (state !== "newer-on-server")
        return emit({ slug, versionId: link.versionId, dir, updated: false, state }, () => out(state === "same"
          ? t("{dir} is up to date with {slug} version {id}", { dir, slug, id: link.versionId })
          : t("Nothing newer to pull. {dir} has changes that are not pushed yet.", { dir })));
    }
    const [{ versionId, zip }, { kind }] = await Promise.all([c.export(slug), c.getSite(slug)]);
    if (!versionId) throw new CliError("The server did not report the exported version");
    const packages = await packagePaths(c, kind), incoming = sentFiles(unzip(zip), packages);
    const local = await localFiles(dir, packages);
    // The download takes time, and the folder can change meanwhile.
    if (before && Object.values(changesIn(local, before)).some(paths => paths.length))
      throw new CliError("This folder changed during the download. Nothing was replaced. Run reslope pull again.", EXIT.changed, { next: next("pull", dir) });
    const kept = await replaceFiles(dir, local, incoming, { ...link, versionId, kind });
    emit({ slug, versionId, dir, files: incoming.size, updated: true, kept }, () => {
      out(t("Updated {dir} to {slug} version {id} ({n} files)", { dir, slug, id: versionId, n: incoming.size }));
      if (kept.length) out(t("Hidden files that are not in this version were left in place: {list}", { list: kept.join(", ") }));
    });
  }

  program.command("push")
    .description(t("Publish a folder. The first push creates an artifact and links the folder to it in .reslope.json; later pushes add a new version."))
    .argument("[dir]", t("folder to publish"), ".")
    .option("-t, --title <title>", t("title for a new artifact"))
    .option("--description <text>", t("one-line description, up to 200 characters"))
    .option("--visibility <state>", t("request main-link access (private, team, unlisted or public)"), parseVisibility)
    .option("--expected-version <id>", t("put this folder on top of this server version instead of the linked one"))
    .action(async (dir: string, flags: { title?: string; description?: string; visibility?: AccessLevel; expectedVersion?: string }) => {
      const link = await readLink(dir);
      if (link) await choose({ folder: link.base });
      const c = client(), onProgress = json() ? undefined : err;
      if (link) sameServer(dir, link);
      if (link && flags.title !== undefined) usage("--title only names a new artifact. Rename with reslope update <slug> --title.");
      if (!link && flags.expectedVersion !== undefined) usage("--expected-version needs a linked folder");
      // Recorded before the upload: an edit made meanwhile then counts as a change.
      const local = await localFiles(dir, await packagePaths(c, link?.kind));
      const expectedVersion = flags.expectedVersion ?? link?.versionId;
      const site = link
        ? await updateFromPath(c, link.slug, await pushTarget(dir, link.kind), { expectedVersion, visibility: flags.visibility, description: flags.description, onProgress })
          .catch(async (error: unknown) => {
            const refused = error instanceof ApiError && error.status === 409;
            if (refused && error.code === "operation_in_progress")
              throw new CliError(t("{message}\nAnother call is still finishing this publication. Run the same command again in a moment.", { message: error.message }), undefined, { cause: error });
            let conflict = refused ? error.currentVersionId : undefined;
            // A package is checked after the upload, and its failure does not name the reason.
            if (!conflict && (refused || error instanceof PackageError)) {
              const id = await c.getSite(link.slug).then(site => site.version.id, () => undefined);
              if (id !== expectedVersion) conflict = id;
            }
            if (conflict)
              throw new CliError(t("{slug} has a newer version {id} than this folder. See where the folder stands with reslope status {dir}. Take the newer version with reslope pull {dir}, or put this folder on top of it with reslope push --expected-version {id} {dir}.", { slug: link.slug, id: conflict, dir }), EXIT.changed, { next: next("status", dir) });
            throw error;
          })
        : (await publishPath(c, dir, { title: flags.title, visibility: flags.visibility, description: flags.description, onProgress })).site;
      const described = await details(c, site, flags);
      let versionId = site.versionId, unlinked: CliError | undefined;
      // The server has saved everything by now, so a failure here must not look like a failed push.
      try {
        versionId ??= (await c.getSite(site.slug)).version.id;
        const files = digests(sentFiles(local, await packagePaths(c, site.kind)));
        await writeLink(dir, { base: base(), slug: site.slug, versionId, kind: site.kind, files });
      } catch (error) {
        const values = { slug: site.slug, dir, message: (error as Error).message };
        // A destination of its own: the slug alone could name a folder that is linked to something else.
        const copy = repair("pull", site.slug, "./" + site.slug);
        unlinked = link
          ? new CliError(t("{slug} was saved, but the link file in {dir} was not updated: {message}\nOnce that is solved, link the folder to the new version with {command}. It drops what you changed in the folder since this push.",
            { ...values, command: next("pull --take-server", dir) }), EXIT.partly)
          : new CliError(t("{slug} was saved, but {dir} is not linked to it: {message}\nDo not push the folder again: that would publish a second artifact. Get a linked copy with {copy}", { ...values, copy: copy.line }), EXIT.partly, { next: copy.next });
      }
      const own = link ? undefined : await made(s, c, site);
      emit({ ...described, slug: site.slug, kind: site.kind, versionId, created: !link, siteUrl: c.absolute(site.url), ...own?.fields }, r => {
        out(`${r.created ? "Published" : "Updated"} ${r.slug}` + (r.versionId ? ": version " + r.versionId : ""));
        out("  site:  " + r.siteUrl);
        own?.lines.forEach(line => io.out(line));
      });
      const missing = partial(s, site, flags, { description: described.descriptionError, updated: !!link });
      if (unlinked) throw missing ? new CliError(unlinked.message + "\n" + missing.message, EXIT.partly, unlinked.detail) : unlinked;
      if (missing) throw missing;
    });
  program.command("pull")
    .description(t("Download an artifact into a new folder and link the folder, so reslope push publishes your changes as its next version. Without a slug, bring the server's newer version into a linked folder."))
    .argument("[slug]", t("artifact to download, or a linked folder to update (default: the current folder)"))
    .argument("[dir]", t("new or empty folder (default: the slug)"))
    .option("--take-server", t("update a linked folder even if it changed; its own changes are lost"))
    .action(async (slug: string | undefined, dir: string | undefined, flags: { takeServer?: boolean }) => {
      // An address always means a new folder: a linked one can belong to another server.
      if (dir === undefined && !s.opened.link && await inPlace(slug)) return updateInPlace(slug ?? ".", !!flags.takeServer);
      if (flags.takeServer) usage("--take-server updates a linked folder: run it there, or name the folder");
      const c = client(false), target = dir ?? slug!;
      const [{ versionId, zip }, info] = await Promise.all([c.export(slug!), c.getSite(slug!)]);
      if (!versionId) throw new CliError("The server did not report the exported version");
      const entries = unzip(zip), packages = await packagePaths(c, info.kind);
      await unpack(entries, target);
      await writeLink(target, { base: base(), slug: slug!, versionId, kind: info.kind, files: digests(sentFiles(entries, packages)) });
      emit({ slug, versionId, dir: target, files: entries.size }, r => out(`Pulled ${slug} version ${r.versionId} into ${r.dir} (${r.files} files)`));
    });
  reads(program.command("status"))
    .description(t("Compare a linked folder with its artifact: the same, changed here, newer on the server, or changed on both sides. Changes nothing."))
    .argument("[dir]", t("linked folder"), ".")
    .action(async (dir: string) => {
      const link = await linked(dir), { slug, versionId } = link;
      const { state, changes, currentVersionId } = await standing(client(false), dir, link);
      emit({ state, slug, dir, linkedVersionId: versionId, currentVersionId, changes }, () => {
        const values = { slug, dir, id: versionId, current: currentVersionId };
        out({
          same: t("The same: {dir} matches {slug} version {id}", values),
          "changed-here": t("Changed here: {dir} has changes since {slug} version {id}. Publish them with reslope push {dir}", values),
          "newer-on-server": t("Newer on the server: {slug} is at version {current}, {dir} is at {id}. Get it with reslope pull {dir}", values),
          "changed-on-both": t("Changed on both sides: {slug} is at version {current}, and {dir} has changes since version {id}. Run reslope pull {dir} to see the choices", values),
        }[state]);
        listed(changes).forEach(out);
      });
    });
}

function revisions(s: Session) {
  const { program, emit, out, client, source } = s;
  const official = program.command("official", { hidden: true }).description(t("Compatibility alias: use versions official"));
  async function designate(slug: string, versionId: string | null) {
    const c = client(), { officialRevision } = await c.getOfficial(slug);
    emit(await c.setOfficial(slug, versionId, officialRevision), r => out(versionId === null
      ? "Official designation removed. Version contents unchanged."
      : `Official version: ${r.officialVersionId}; previous designation: ${r.previousOfficialVersionId ?? "none"}. Latest unchanged.`));
  }
  official.command("set").argument("<slug>").argument("<versionId>")
    .action(designate);
  official.command("clear").argument("<slug>")
    .action((slug: string) => designate(slug, null));
  const versions = program.command("versions").description(t("List, compare, await, restore and designate versions of an artifact"));
  reads(versions.command("list", { isDefault: true })).description(t("Show the version history, newest first, and who made each version")).argument("<slug>")
    .action(async (slug: string) => {
      const c = client(false), [{ versions: rows, currentVersionId }, { officialVersionId }] = await Promise.all([c.listVersions(slug, { authors: true }), c.getOfficial(slug)]);
      const authored = rows.map(withAuthor);
      emit({ slug, currentVersionId, officialVersionId, versions: authored }, () => authored.forEach(row => out([row.id, new Date(row.createdAt).toISOString(), row.source ?? "",
        [row.id === currentVersionId && "current", row.id === officialVersionId && "official"].filter(Boolean).join(","), authorText(row.author)].join("\t"))));
    });
  versions.command("restore").description(t("Restore an earlier version as a new current version")).argument("<slug>").argument("<versionId>")
    .action(async (slug: string, id: string) => restore(slug, id));
  versions.command("official").description(t("Designate the single official version, or clear it; latest contents are unchanged"))
    .argument("<slug>").argument("[versionId]").option("--clear", t("remove the official designation"))
    .action((slug: string, id: string | undefined, flags: { clear?: boolean }) => {
      if (!!id === !!flags.clear) usage("Give a version ID or --clear");
      return designate(slug, id ?? null);
    });
  async function restore(slug: string, id: string) {
    emit(await client().rollback(slug, id), r => out(`Restored ${slug}: new version ${r.versionId}`));
  }
  program.command("rollback", { hidden: true }).description(t("Compatibility alias: use versions restore")).argument("<slug>").argument("<versionId>")
    .action(restore);
  program.command("lifecycle").description(t("Manage artifact lifecycle"))
    .command("set").description(t("Mark an artifact as active, retired or superseded by another")).argument("<slug>").addArgument(new Argument("<state>", t("the new state")).choices(["active", "retired", "superseded"]))
    .option("--replacement <slug>", t("Same-workspace replacement"))
    .option("--reason <text>", t("Reason visible to readers"))
    .option("--draft", t("Mark as Draft"))
    .option("--no-draft", t("Clear Draft"))
    .option("--expected-revision <revision>", t("Use the revision from artifact info"), Number)
    .action(async (slug: string, state: string, flags: { reason?: string; replacement?: string; draft?: boolean; expectedRevision?: number }) => {
      const c = client();
      const expectedRevision = flags.expectedRevision ?? (await c.getSite(slug)).status?.revision;
      if (expectedRevision === undefined) throw new CliError("You do not have permission to manage artifact status", EXIT.failed, { code: "forbidden", denied: true });
      const fields = { state, expectedRevision, replacementSlug: flags.replacement, reason: flags.reason, draft: flags.draft };
      const parsed = lifecycleChangeSchema.safeParse(Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)));
      if (!parsed.success) usage("Invalid artifact status change");
      emit(await c.setLifecycle(slug, parsed.data), r => out(statusLabel(r.status) || "Active"));
    });

  type Edit = { file?: string; old?: string; new?: string; edits?: string; capabilities?: string; expectedVersion: string; fromVersion?: string };
  program.command("edit")
    .description(t("Edit one remote text file using exact replacements or a complete local file"))
    .argument("<slug>").argument("<path>", t("Remote file to patch, or local replacement file (- for stdin) with --file"))
    .option("--file <relpath>", t("Remote filename for a complete replacement"))
    .option("--edits <file>", t("Read ordered replacements from a JSON array of old_str and new_str pairs"))
    .option("--old <text>", t("Exact text to match once"))
    .option("--new <text>", t("Replacement text, or an empty string to delete the match"))
    .requiredOption("--expected-version <id>", t("Version read before editing. Conflicts exit 4."))
    .option("--from-version <id>", t("With --file: build on this earlier version instead of the current one. What came after it is not in the new version."), identifier)
    .option("--capabilities <file>", capabilityOption)
    .action(async (slug: string, path: string, opts: Edit) => {
      const { fromVersion, file, old, new: replacement, edits, expectedVersion } = opts;
      const patch = old !== undefined || replacement !== undefined;
      const whole = !patch && edits === undefined;
      if (!whole && (file !== undefined || (patch && (edits !== undefined || old === undefined || replacement === undefined))))
        usage("Use either --edits or both --old and --new for a patch. Omit --file.");
      if (!whole && fromVersion !== undefined) usage("--from-version needs a complete file with --file: the server applies --old, --new and --edits only to the current version. Get the old text with reslope read SLUG --file PATH --version-id ID");
      if (whole && file === undefined) usage("A complete replacement requires --file.");
      const declaration = await capabilities(opts.capabilities);
      if (file !== undefined) {
        const content = await source(path), c = client(), info = await c.getSite(slug, fromVersion);
        if (!info.files) throw new CliError("You do not have edit access to this artifact", EXIT.failed, { code: "forbidden", denied: true });
        const single = info.kind === "single";
        if (single && !info.files.includes(file)) usage("--file must name the single page shown by info");
        const result = await c.edit(slug, { path: single ? undefined : file, content, capabilities: declaration, baseVersionId: fromVersion }, expectedVersion);
        const steps = guidance(c, result), notIncluded = fromVersion === undefined || fromVersion === expectedVersion ? undefined : t("It builds on version {id}. What came after that is not in it.", { id: fromVersion });
        emit({ ...result, liveNextSteps: steps.liveNextSteps, fromVersion, notIncluded }, r => { out(`Edited ${slug}/${file}: new version ${r.versionId}`); if (notIncluded) out(notIncluded); });
        return report(s, steps);
      }
      const raw = edits === undefined ? undefined : await readFile(edits, "utf8");
      let changes: unknown;
      try { changes = raw === undefined ? [{ old_str: old, new_str: replacement }] : JSON.parse(raw); }
      catch { return usage("The --edits file must contain a JSON array."); }
      const parsed = z.fromJSONSchema(patchRequestSchema.properties.edits).safeParse(changes);
      if (!parsed.success) usage("Supply 1 to 64 replacements with nonempty old_str and string new_str.");
      try {
        const args = { slug, path, edits: parsed.data as PatchEdit[], expected_version: expectedVersion };
        emit(await client().patch(args, declaration), r => {
          out(`Edited ${slug}/${path}: new version ${r.versionId}`);
          r.edits.forEach(edit => out(edit.at));
        });
      } catch (error) {
        throw advised(error);
      }
    });
  copying(s);
}

/** The server's message, with what to change in the call below it. */
function advised(error: unknown) {
  const hint = advice(error);
  return hint === undefined ? error : new CliError((error as Error).message + "\n" + hint, undefined, { cause: error });
}

type Find = { limit?: number; public?: boolean; cursor?: string; tag?: string[]; passages?: number; maxChars?: number; includeDrafts?: boolean };
function library(s: Session) {
  const { program, emit, out, err, client, context, opened, page: follow } = s, filtered = filteredFind(s, statusLabel);
  const label = (row: SiteRow) => {
    const status = statusLabel(row.status);
    return row.title + (status ? " · " + status : "");
  };
  function section(name: string, rows: SiteRow[]) {
    out(`${name} (${rows.length}):`);
    for (const row of rows) out(oneLine(`  ${row.slug.padEnd(14)} ${row.kind.padEnd(9)} ${(row.access ?? row.visibility ?? "").padEnd(9)} ${label(row)}`));
  }
  async function browse({ limit: asked, cursor, public: catalog }: Find) {
    if (s.anonymous() && !catalog) {
      if (cursor !== undefined) usage("With --anonymous and without words, find shows everything at once and takes no --cursor");
      const { rows, none } = await published(s), owned = rows.slice(0, asked);
      return emit({ scope: "anonymous", owned, total: rows.length }, () => {
        if (!rows.length) return out(none);
        section(t("published without an account from this computer"), owned);
        if (owned.length < rows.length) err(t("There are {n}. Leave out --limit to see all", { n: rows.length }));
      });
    }
    const c = client(!catalog), limit = asked ?? 50, scope = catalog ? "public" : "mine";
    const page = await (catalog ? c.publicSites(limit, cursor) : c.mySites(limit, cursor));
    emit({ scope, ...page }, () => {
      if (catalog) {
        out("Public catalog — these are not necessarily your sites:");
        if (!page.sites?.length) out("no public sites");
        for (const row of page.sites ?? []) out(row.slug + "  [public] " + label(row));
      } else {
        section("owned", page.owned ?? []);
        if (page.collaborating?.length) section("collaborating", page.collaborating);
      }
    });
    if (page.hasMore && page.nextCursor)
      err(follow({ op: "find", args: { scope, limit, cursor: page.nextCursor } }));
  }
  async function search(words: string[], flags: Find & Filters) {
    const { limit, tag: tags, drafts, includeDrafts: include_drafts = drafts, current, passages, maxChars: max_chars, cursor } = flags;
    if (limit && limit > 50) usage("search limit is at most 50; omit keywords to list with a limit up to 200");
    const c = client(false), query = words.join(" ");
    const result = await c.search(query, limit, tags, include_drafts, { passages, max_chars, cursor, ...current && { active_only: true } });
    const results = result.results.map(hit => ({ ...hit, url: c.absolute(hit.url) }));
    emit({ ...result, scope: "discoverable", results }, () => {
      out("Discoverable results (owned, collaborative and other public works; visibility is separate):");
      if (!results.length) out("no matches");
      for (const hit of results) {
        out(oneLine(`${hit.slug}  [${hit.relationship ?? "discoverable"}] ${hit.kind.padEnd(8)} ${(hit.access ?? hit.visibility ?? "").padEnd(8)} ${hit.title}`));
        const status = statusLabel(hit.status);
        if (status) out("    " + status);
        if (hit.tags?.length) out("    tags: " + hit.tags.join(", "));
        if (!hit.matches && hit.snippet) out("    " + hit.snippet);
        for (const m of hit.matches ?? []) out(`    ${m.at}  ${m.snippet}`);
      }
    });
    if (result.next) err(follow({ op: "find", args: {
      limit, tags, include_drafts, passages, max_chars, cursor: result.next, query, ...current && { current },
    } }));
  }

  reads(program.command("list", { hidden: true })).description(t("Compatibility alias: use find without keywords"))
    .action(() => browse({}));
  reads(program.command("info")).description(t("Inspect a remote artifact: kind, current version, files and history; optionally sharing records")).argument("<slug>").option("--shares", t("include share summaries (requires owner permission)"))
    .option("--version-id <id>", t("show the files and details of this version"), identifier)
    .action(async (slug: string, opts: { shares?: boolean; versionId?: string }) => {
      const c = client(!!opts.shares);
      const [info, history, designation] = await Promise.all([c.getSite(slug, opts.versionId), c.listVersions(slug, { authors: true }), c.getOfficial(slug)]);
      if (opts.versionId !== undefined && info.version.id !== opts.versionId) throw new CliError("The server did not show this version");
      const shares = opts.shares ? { shares: (await c.listShares(slug)).shares.map(share => ({ ...share, url: undefined })) } : undefined;
      const { currentVersionId } = history, versions = history.versions.map(withAuthor), asked = opts.versionId === undefined && !opened.link ? undefined : { ...info.version, author: versions.find(row => row.id === info.version.id)?.author ?? null };
      const link = opened.link && await linkRights(c, opened, info.version.id);
      emit({ ...info, ...shares, ...designation, ...asked && { version: asked }, content: undefined, currentVersionId, versions, link }, () => {
        out(oneLine(`${info.title} — ${info.kind} — ${c.absolute(info.url)}`));
        if (link) out(t(link.kind === "main" ? "address: main link" : "address: separate link") + ", " + t(!link.allows ? "the server does not say what it allows"
          : link.allows === "view" ? "you can view" : link.allows === "comment" ? "you can view and comment" : "you can view, comment and edit") + (link.signInFirst ? t(" (without a sign-in only view)") : ""));
        const status = statusLabel(info.status);
        if (status) out(status);
        if (info.description) out("description: " + oneLine(info.description));
        const count = versions.length, shared = !!context().shareToken;
        const summary = shared ? `${count} ${count === 1 ? "version" : "versions"} visible through this share link` : count + " in history";
        out(`current version: ${currentVersionId ?? (shared ? "not opened by this share link" : "none")}  (${summary})`);
        out("official version: " + (designation.officialVersionId ?? "none"));
        if (asked) out(oneLine(t("this version: {id}, {date}, {source}, by {author}", { id: asked.id, date: new Date(asked.createdAt ?? 0).toISOString(), source: asked.source ?? "", author: authorText(asked.author) })));
        if (shares) out(`share records: ${shares.shares.length} (secret links are not returned)`);
        const files = info.files;
        out(files ? `files (${files.length}): ${files.slice(0, 20).join(", ")}${files.length > 20 ? ", …" : ""}`
          : "files: not shown (reading file names and source needs edit access)");
      });
    });
  filterOptions(reads(program.command("find")).description(t("Show my remote artifacts; with keywords, search pages, reports and documents you can read"))
    .argument("[query...]", t("omit for owned/collaborative works; keywords search titles and contents, including team-shared and public works"))
    .option("-n, --limit <n>", t("listing page size without keywords (default 50, max 200); keyword search limit (default 10, max 50)"), resultLimit)
    .option("--cursor <cursor>", t("Continue a previous search or listing"))
    .option("--passages <n>", t("Passages per keyword hit (0–5, default 2)"), Number)
    .option("--max-chars <n>", t("Keyword answer character budget (default 6000)"), Number)
    .option("--public", t("explicit public catalog, not my sites; omit keywords"))
    .addOption(new Option("--include-drafts", t("Compatibility alias: use --drafts")).hideHelp())
    .option("-t, --tag <tag>", t("only artifacts with this tag (repeatable, e.g. -t project:cloud -t type:report)"), (value: string, previous: string[] = []) => [...previous, value]))
    .addHelpText("after", t("The filters --folder to --sort list your library, with words looked for in the title only. Tags of the same group are alternatives there, and in a search all must fit. Combined filters must all fit; a combination that the server would ignore stops with exit code 2."))
    .addHelpText("after", t("Without keywords, lists one newest-first page (default 50, max 200) and prints the --cursor command for the next page on stderr. Personal lists require a personal account. Empty lists do not mean signed out. Failures never fall back silently: use whoami to diagnose, or find --public to explicitly view public works. Keyword results retain relationship labels independently of visibility."))
    .action(async (words: string[], flags: Find & Filters) => {
      if (await filtered(words, flags)) return;
      const { tag, cursor, maxChars, passages } = flags;
      if (!words.length && (passages !== undefined || maxChars !== undefined || (cursor && tag?.length)))
        usage("Passages, character budget and search continuation require keywords");
      if (!z.fromJSONSchema(findRequestSchema).safeParse({ passages, max_chars: maxChars }).success)
        usage("Passages must be 0–5 and the character budget must be 512–300000.");
      if (words.length || tag?.length) {
        if (flags.public) usage("--public lists the public catalog without keywords; omit --public for labeled keyword search");
        return search(words, flags);
      }
      return browse(flags);
    });

  program.command("tags").description(t("List tag groups and tags in use; with a slug, show or replace that artifact's tags"))
    .argument("[slug]", t("artifact identifier"))
    .argument("[tags...]", t("the complete new set, e.g. project:cloud type:report email (replaces current tags)"))
    .option("--clear", t("remove all tags from the artifact"))
    .addHelpText("after", t("Tags are flat (email) or group:value where group is listed here (project, type, ...). Reuse values in use; only administrators add groups."))
    .action(async (slug: string | undefined, tags: string[], { clear }: { clear?: boolean }) => {
      const write = !!(tags.length || clear), c = client(!!slug && write);
      if (!slug) return emit(await c.tagCatalog(), catalog => {
        out("groups: " + (catalog.groups.map(g => g.name).join(", ") || "none"));
        for (const entry of catalog.tags) out(String(entry.count).padStart(4) + "  " + entry.tag);
        if (!catalog.tags.length) out("no tags in use");
      });
      if (!write) return emit(await c.siteTags(slug), r => out(r.tags.join(", ") || "no tags"));
      emit(await c.setSiteTags(slug, clear ? [] : tags), r => {
        out("tags: " + ((r.tags as string[]).join(", ") || "none"));
        if (r.newTags.length) out("new (not used elsewhere yet): " + r.newTags.join(", "));
      });
    });
  type Settings = { title?: string; description?: string; tags?: string; folder?: string; dataCopy?: "on" | "off"; confirm?: true; dryRun?: true };
  program.command("set").description(t("Change an artifact's title, description, tags, folder or whether others may copy its data; creates no version"))
    .argument("<slug...>", t("artifact identifier; several, up to 100, only with --folder alone"))
    .option("-t, --title <title>", t("new display title"))
    .option("--description <text>", t("one-line description, up to 200 characters; \"\" removes it"))
    .option("--tags <list>", t("the complete new set, comma-separated, e.g. project:cloud,type:report; \"\" removes all"))
    .option("--folder <id>", t("folder ID from folders list, or none to unfile"))
    .addOption(new Option("--data-copy <state>", t("alone, for one artifact: whether the shared data can be copied with fork --with-data; only the owner can set it")).choices(["on", "off"]))
    .option("--confirm", t("with --folder alone: move also if that changes how an artifact is shared"))
    .option("--dry-run", t("with --folder alone: show what the move would change, and change nothing"))
    .addHelpText("after", t("Several artifacts move together or not at all. Moving into a shared folder replaces the access of an artifact, also one that you set by hand. Moved out, what followed the folder follows your shared library or your sharing defaults, and what you set by hand stays as it is. If sharing changes, the command lists each change and asks in a terminal. Elsewhere and with --json it needs --confirm, and stops with exit code 2 without it. Use preview for the feed card and lifecycle for retiring or superseding."))
    .action(async (names: string[], flags: Settings) => {
      const { title, description, tags, folder, dataCopy, confirm, dryRun } = flags, [slug, ...more] = new Set(names), alone = [title, description, tags].every(value => value === undefined);
      if (dataCopy) {
        if (more.length || [title, description, tags, folder, confirm, dryRun].some(value => value !== undefined)) usage("--data-copy stands alone, for one artifact. Make the other changes in a call of their own");
        return setDataCopy(s, input(() => identifier(slug)), dataCopy === "on");
      }
      if (alone && folder === undefined) usage("Give at least one of --title, --description, --tags, --folder or --data-copy");
      if (title !== undefined && !title.trim()) usage("--title cannot be empty");
      if (folder !== undefined && !folder.trim()) usage("--folder needs a folder ID or none");
      if ((confirm || dryRun) && (!alone || folder === undefined)) usage("--confirm and --dry-run are only for --folder alone");
      const place = folder === "none" ? null : folder!;
      if (more.length || confirm || dryRun) {
        if (!alone) usage("Several artifacts take only --folder. Set the title, description and tags of one at a time");
        return move([slug, ...more], place, { confirm, dryRun });
      }
      const c = client(), result: Record<string, unknown> = { slug }, failures: string[] = [];
      let saved = false, cause: unknown;
      const apply = async (field: string, change: () => Promise<unknown>) => {
        try { Object.assign(result, await change()); saved = true; }
        catch (error) { cause ??= error; failures.push(`${field}: ${error instanceof Error ? error.message : String(error)}`); }
      };
      if (title !== undefined) await apply("title", () => c.rename(slug, title));
      if (description !== undefined) await apply("description", () => c.setSiteDescription(slug, description));
      if (tags !== undefined) await apply("tags", () => c.setSiteTags(slug, tags.split(",").map(tag => tag.trim()).filter(Boolean)));
      if (folder !== undefined) await apply("folder", () => c.moveToFolder(slug, place));
      // The server files nothing into or out of a shared folder without a preview.
      if (alone && answer(cause)?.status === 409) return move([slug], place);
      if (!saved) throw new CliError(`Nothing was saved (${failures.join("; ")}).`, undefined, { cause });
      emit<Record<string, unknown>>({ ...result, slug, failures }, r => {
        if (title !== undefined && r.title) out("title: " + r.title);
        if (description !== undefined && "description" in r) out("description: " + (r.description ?? "none"));
        if (tags !== undefined && Array.isArray(r.tags)) out("tags: " + ((r.tags as string[]).join(", ") || "none"));
        if (folder !== undefined && "folderId" in r) out("folder: " + (r.folderId ?? "Unfiled"));
      });
      if (failures.length) throw new CliError(`Some changes were not saved (${failures.join("; ")}). The others were saved; rerun set with only the failed options.`, EXIT.partly);
    });
  program.command("description", { hidden: true }).description(t("Compatibility alias: use set --description"))
    .argument("<slug>", t("artifact identifier"))
    .argument("[text...]", t("the new description"))
    .option("--clear", t("remove the description"))
    .action(async (slug: string, words: string[], { clear }: { clear?: boolean }) => {
      const write = !!(clear || words.length), c = client(write);
      const r = write ? await c.setSiteDescription(slug, clear ? "" : words.join(" ")) : await c.siteDescription(slug);
      emit(r, value => out(value.description ?? "no description"));
    });
  type Preview = { card?: string; png?: string; html?: string; clear?: boolean; auto?: boolean; page?: boolean; expectedVersion?: string; expectedPreviewRevision?: string; save?: string; for?: "link" };
  program.command("preview").description(t("Show or set an artifact's feed card without a new version; works for single pages too"))
    .argument("<slug>", t("artifact identifier"), identifier)
    .option("--card <json>", 'server-rendered card, e.g. \'{"headline":"Q3 churn","summary":"Who left and why","facts":["Cloud","Q3"]}\'')
    .option("--html <file>", t("static HTML card (scripts are removed), 1280x800"))
    .option("--png <file>", t("PNG card, 1280x800"))
    .option("--auto", t("card from the title, description, tags and first heading"))
    .option("--page", t("screenshot the page itself"))
    .option("--clear", t("remove the custom preview"))
    .option("--expected-version <id>", t("require this current artifact version before writing"))
    .option("--expected-preview-revision <n>", t("require this preview revision before writing"))
    .option("--save <file>", t("save the picture that the library shows to this file"))
    .addOption(new Option("--for <what>", t("with --save: the picture that chats show for a link to the artifact")).choices(["link"]))
    .action(async (slug: string, { save, for: shown, ...flags }: Preview) => {
      if (save !== undefined || shown) {
        if (!save || Object.keys(flags).length) usage("--save FILE stands alone, or with --for link");
        return savePicture(s, slug, save, !!shown);
      }
      const { expectedVersion: expected_version, expectedPreviewRevision: expected_preview_revision, ...actions } = flags;
      const choices = Object.entries(actions).filter(([, v]) => v !== undefined && v !== false);
      if (choices.length > 1) usage("choose one of --card, --html, --png, --auto, --page or --clear");
      const c = client(choices.length > 0), guard = { expected_version, expected_preview_revision };
      async function request() {
        switch (choices[0]?.[0]) {
          case "clear": return c.clearSitePreview(slug, guard);
          case "auto": return c.setSitePreview(slug, { auto: true }, guard);
          case "page": return c.setSitePreview(slug, { page: true }, guard);
          case "png": case "html": case "card": return c.setSitePreview(slug, await cardOf(flags), guard);
          default: return c.sitePreview(slug);
        }
      }
      emit(await request(), r => out("preview: " + r.source + (r.revision ? " (revision " + r.revision + ")" : "")));
    });
  reads(program.command("search", { hidden: true })).description(t("Compatibility alias: use find <keywords>"))
    .argument("<query...>").option("-n, --limit <n>", t("maximum results (1-50)"), resultLimit)
    .action(search);
  const move = filing(s);
  program.command("move", { hidden: true }).description(t("Compatibility alias: use set --folder"))
    .argument("<slug>", t("existing artifact slug, including a just-published artifact"))
    .option("--folder <id>", t("folder ID from folders list"))
    .option("--unfiled", t("remove the current folder assignment"))
    .addHelpText("after", t("Choose exactly one of --folder or --unfiled. Repeating a move is safe. Missing/inaccessible targets fail explicitly. If publication succeeded but moving failed, retry only the move."))
    .action(async (slug: string, { folder, unfiled }: { folder?: string; unfiled?: boolean }) => {
      if (unfiled ? folder !== undefined : !folder?.trim()) usage("Choose exactly one nonempty --folder <id> or --unfiled");
      emit(await client().moveToFolder(slug, folder ?? null), r =>
        out(`${r.slug} moved to ${r.folderId ?? "Unfiled"}. Content and sharing are unchanged.`));
    });
}

function reading(s: Session) {
  const { program, client, out, err, emit, json, page, shareNotice } = s;
  const notice = () => { const line = shareNotice(); if (line) err(line); };
  function count(value?: string) {
    if (value === undefined) return;
    if (!/^\d+$/.test(value)) usage("Grep counts must be integers.");
    return Number(value);
  }
  type Grep = { source?: boolean; file?: string; ignoreCase?: boolean; context?: string; limit?: string;
    filesWithMatches?: boolean; versionId?: string; cursor?: string; maxChars?: string };
  reads(program.command("grep")).description(t("Find literal text inside one remote artifact"))
    .argument("<pattern>").argument("<slug>")
    .option("--source", t("Search original files (requires source access)"))
    .option("--file <glob>", t("Limit files to this path glob"))
    .option("-i, --ignore-case", t("Ignore case"))
    .option("-C, --context <chars>", t("Characters of context on each side"))
    .option("-m, --limit <n>", t("Maximum hits per page"))
    .option("-l, --files-with-matches", t("Print only the slug and title of a matching artifact"))
    .option("--version-id <id>", t("Search this exact authorized version"))
    .option("--cursor <cursor>", t("Continue a previous search"))
    .option("--max-chars <n>", t("Maximum characters in the JSON answer"))
    .action(async (q: string, slug: string, flags: Grep) => {
      const { source, file, ignoreCase, context, limit, filesWithMatches, versionId: version_id, cursor, maxChars } = flags;
      let matched = false;
      try {
        const args = { slug, q, in: source ? "source" : undefined, file, case: ignoreCase ? false : undefined,
          context: count(context), limit: count(limit), version_id, cursor, max_chars: count(maxChars) } satisfies GrepRequest;
        const c = client(false), answer = await c.grep(args);
        matched = answer.count > 0;
        const brief = filesWithMatches && matched && !json();
        if (brief) out(slug + "\t" + oneLine((await c.siteTitle(slug, answer.versionId)).title));
        else if (json()) out(JSON.stringify(answer));
        else for (const hit of answer.matches) {
          const text = hit.before + hit.match + (hit.truncated ? "…" : "") + hit.after;
          out([hit.slug, hit.at, oneLine(text)].join("\t"));
        }
        if (answer.next && !brief) {
          err(page({ op: "grep", args: { ...args, cursor: answer.next, version_id: answer.versionId } }, { filesWithMatches }));
          notice();
        }
      } catch (error) {
        // Without the "error 404:" that other commands print.
        throw answer(error) && advice(error) === undefined ? new CliError((error as Error).message, undefined, { cause: error }) : advised(error);
      }
      // As in grep: nothing went wrong, and there is nothing to report.
      if (!matched) throw new CliError("", EXIT.failed);
    });
  for (const command of [reads(program.command("ls", { hidden: true })).description(t("Compatibility alias: use outline")),
    reads(program.command("outline")).description(t("Show the extracted text outline of an artifact"))]) command
    .argument("<slug>").option("--version-id <id>", t("Read this exact authorized version"))
    .action(async (slug: string, flags: { versionId?: string }) => {
      const { outline = [] } = await client(false).readText(slug, { ...flags, maxChars: 1 });
      emit(outline, rows => rows.forEach(row => out([row.file, row.source, row.chars].join("\t"))));
    });
  reads(program.command("read")).description(t("Read a remote report/document for summarizing or reuse; --file reads one original text file"))
    .argument("<slug>").option("-f, --file <relpath>", t("one file of the tree, verbatim (text types only)"))
    .option("--version-id <id>", t("read this exact authorized version"))
    .option("--at <locator>", t("locator from find, grep or read; exclusive with --offset"))
    .option("--offset <n>", t("character offset for extracted text, or byte offset with --file; exclusive with --at"), (v) => Number(v))
    .option("--max-chars <n>", t("cut the text after this many characters (bytes with --file when paging; default 20000)"), (v) => Number(v))
    .action(async (slug: string, flags: NonNullable<Parameters<ReslopeClient["readText"]>[1]>) => {
      const { file, maxChars: max_chars, at, offset } = flags;
      if (at !== undefined && offset !== undefined) usage("pass --at or --offset, not both");
      const c = client(false), text = await c.readText(slug, flags);
      emit({ ...text, url: c.absolute(text.url) }, r => {
        const label = statusLabel(r.status);
        if (label) err(label);
        out(r.text);
        if (r.next) {
          const unit = file && (at !== undefined || offset !== undefined) ? "bytes" : "characters";
          const args = { slug, at: r.next, file, version_id: r.versionId, max_chars };
          err(`(truncated: ${r.total ?? r.chars} ${unit} in total; continue: ${page({ op: "read", args })})`);
          notice();
        } else if (r.truncated) err(`(truncated: ${r.chars} characters in total; raise --max-chars to see more)`);
      });
    });
  const comments = program.command("comments").description(t("Read and write comments: read feedback and its exact context before updating the same artifact, answer it and resolve it. Only mark-read marks comments as read"));
  const feedback = (value: unknown) => out(JSON.stringify(value, null, json() ? undefined : 2));
  commentReading(s, comments, pageLimit);
  reads(comments.command("read")).argument("<slug>").argument("<thread-id>").description(t("Read discussion; follow messages.nextCursor using --cursor until null"))
    .option("--cursor <cursor>", t("read another messages page")).option("--limit <n>", t("continuation page size"), pageLimit)
    .action(async (slug: string, thread: string, { cursor, limit }: { cursor?: string; limit?: number }) => {
      if (limit && !cursor) usage("--limit requires --cursor");
      feedback({ ...await client(false).readComment(slug, thread, cursor, limit), dataTrust: "untrusted" });
    });
  reads(comments.command("context")).argument("<slug>").argument("<thread-id>").description(t("Exact original version, anchor, quoted context and independent source/edit capabilities"))
    .action(async (slug: string, thread: string) => feedback(await client(false).commentContext(slug, thread)));
}

const link = (share: { url: string; passcode?: string }) =>
  share.url + (share.passcode ? "  (passcode " + share.passcode + ")" : "");

function sharing(s: Session) {
  const { io, program, emit, out, err, client, next, repair } = s;
  const links = program.commands.find(command => command.name() === "access")!
    .command("links").description(t("Advanced: independent links with their own access and isolated discussion"));
  reads(links.command("list")).description(t("Show the independent links of an artifact: name, who can open it, what they may do, version, expiry and people. Leaves out the secret addresses"))
    .argument("<slug>").option("--show-urls", t("also show the address of each link, which is a secret"))
    .action(async (slug: string, { showUrls }: { showUrls?: true }) => {
      const { shares } = await client().listShares(slug);
      emit({ slug, links: shares.map(share => ({ ...linkView(share), ...showUrls && { url: share.url ?? null } })) }, () => {
        if (!shares.length) out("No independent links.");
        for (const share of shares) io.out(linkLine(share) + (showUrls ? "\t" + (share.url ?? t("(address not stored)")) : ""));
      });
    });
  const revoke = async (slug: string, id: string) => emit(await client().revokeShare(slug, id), () => out("Independent share revoked."));
  for (const command of [program.command("revoke-share", { hidden: true }).description(t("Compatibility alias: use access links revoke")),
    links.command("revoke").description(t("Revoke an independent link; main-link access is unchanged"))])
    command.argument("<slug>").argument("<share-id>").action(revoke);
  const parseLinkPolicy = (value: string) => { const policy = parsePolicy(value); if (!policy) throw new InvalidArgumentError(t("policy is required")); return policy; };
  type Share = Omit<Parameters<ReslopeClient["createShare"]>[1], "policy"> & { policy?: SharePolicy; expires?: number; to?: string[] };
  for (const command of [program.command("share", { hidden: true }).description(t("Compatibility alias: use access links create")),
    links.command("create").description(t("Create an independent link and isolated discussion; ordinary sharing uses access"))]) command
    .argument("<slug>")
    .option("-p, --policy <policy>", t("public | login | people | passcode (default: public, or people with --to)"), parseLinkPolicy)
    .option("--to <email...>", t("invite these people; the link then has policy people"), parseEmail)
    .option("--mode <mode>", t("view | comment | edit"), parseMode, "view")
    .option("--version-id <id>", t("pin a view/comment link to this version"))
    .option("-l, --label <label>", t("a label to tell links apart"))
    .option("--expires <days>", t("7, 30 or 90"), (v) => { const n = Number(v); if (![7, 30, 90].includes(n)) throw new InvalidArgumentError(t("expires must be 7, 30 or 90")); return n; })
    .option("--passcode <code>", t("choose the passcode (policy passcode); omitted = generated"))
    .action(async (slug: string, { expires, to, policy = to ? "people" : "public", ...options }: Share) => {
      if (to && policy !== "people") usage("--to invites people, so it needs --policy people");
      const emails = [...new Set(to)];
      assertPeopleFit(emails);
      const c = client(), created = await c.createShare(slug, { ...options, policy, expiresInDays: expires });
      let { share } = created, failure: unknown;
      if (emails.length) {
        try { ({ share } = await c.updateShare(slug, share.id, { grants: emails.map(email => ({ email })) }, share.revision)); }
        catch (error) { failure = error; }
      }
      const { people } = linkView(share);
      emit({ ...created, share, ...policy === "people" && { people } }, r => {
        out(link(r));
        if (people.length) io.out(t("Invited: {names}", { names: people.map(personName).join(", ") }));
        if (people.some(person => person.pending)) out("Pending: no account here has this verified address yet. The link opens for them once they sign in with it, if this server lets them sign in.");
      });
      if (failure) {
        // Each address is part of its option, which would otherwise take the slug as well.
        const { line, next } = repair(["access links update", ...emails.map(email => "--add=" + quote(email))].join(" "), slug, share.id);
        throw new CliError(`The link was created, but inviting people failed: ${failure instanceof Error ? failure.message : failure}. Invite them with: ${line}`, EXIT.partly, { next });
      }
      if (policy === "people" && !to) err("Nobody is invited yet, so nobody can open this link. Invite people with: " + next("access links update --add=EMAIL", slug, share.id));
    });

  type Update = LinkRequest & PasscodePlace & { dryRun?: true };
  passcodeOptions(links.command("update").description(t("Change an independent link in place: its address stays the same"))
    .argument("<slug>").argument("<link-id>", t("ID from access links list"))
    .option("-l, --label <label>", t("a label to tell links apart; \"\" removes it"))
    .option("-p, --policy <policy>", t("who can open it: public | login | people | passcode"), parseLinkPolicy)
    .option("--mode <mode>", t("what they may do: view | comment | edit"), parseMode)
    .option("--expires <days>", t("7, 30 or 90 days from now, or never"), (value): LinkRequest["expires"] => {
      if (value === "never") return value;
      if (["7", "30", "90"].includes(value)) return Number(value);
      throw new InvalidArgumentError(t("expires must be 7, 30, 90 or never"));
    })
    .option("--version-id <id>", t("fix the link to this version, or latest to follow the newest"))
    .option("--new-passcode", t("replace the passcode; needs --out or --show-passcode")))
    .option("--add <email...>", t("invite these people to a link with policy people"), parseEmail)
    .option("--remove <person...>", t("take these people off the link: email address, or the user ID that access links list shows"), parsePerson)
    .option("--dry-run", t("show the link before and after, and send nothing"))
    .addHelpText("after", t("Only what you name changes. Write the slug and the link ID first: --add and --remove take every word that follows them. Everything is saved together or not at all. If somebody else changed the link meanwhile, nothing is saved and the exit code is 4. Whoever loses this link keeps access they have another way, such as a role or the main link."))
    .action(async (slug: string, id: string, { out: file, showPasscode, dryRun, ...request }: Update) => {
      if (!Object.keys(request).length) usage("Give at least one of --label, --policy, --mode, --expires, --version-id, --new-passcode, --add or --remove");
      if ((file !== undefined || showPasscode) && !request.newPasscode && request.policy !== "passcode") usage("--out and --show-passcode are for a new passcode: add --new-passcode or --policy passcode");
      const c = client(), present = (await c.listShares(slug)).shares.find(share => share.id === id);
      if (!present) throw new CliError(t("{slug} has no link {id}", { slug, id }), EXIT.failed, { code: "not_found", next: next("access links list", slug) });
      if (present.status === "revoked") throw new CliError("This link is revoked, and a revoked link never comes back. Create a new one with reslope access links create.", EXIT.failed, { code: "share_revoked" });
      const { terms, needsPasscode, after, changed } = planLink(present, request);
      if (needsPasscode && file === undefined && !showPasscode) usage("This gives the link a new passcode. Say where it goes: --out FILE, or --show-passcode to print it");
      const report = (link: ShareLink, extra: object = {}) => {
        const more = changed ? moreAccess(present, link) : [];
        emit({ slug, link: linkView(link), changed, ...changed && { before: linkView(present), moreAccess: more }, dryRun, ...extra }, () => {
          if (!changed) return io.out(t("Nothing changed: {link}", { link: linkLine(link) }));
          if (dryRun) out("Nothing was sent.");
          io.out(t("Before: {link}", { link: linkLine(present) }));
          io.out(t(dryRun ? "It would be: {link}" : "Now: {link}", { link: linkLine(link) }));
          for (const line of more) io.out(t("More access: {line}", { line }));
          if (needsPasscode && present.hasPasscode) out(dryRun ? "The old passcode would stop working." : "The old passcode no longer works.");
        });
      };
      if (!changed) return report(present);
      if (dryRun) {
        if (terms.versionId && !(await c.listVersions(slug)).versions.some(version => version.id === terms.versionId))
          throw new CliError(t("{slug} has no version {id}", { slug, id: terms.versionId }), EXIT.failed, { code: "not_found", next: next("versions list", slug) });
        return report(after);
      }
      const passcode = needsPasscode ? newPasscode() : undefined;
      // Before the server knows it: a passcode that cannot be stored must not replace the one in use.
      if (passcode && file !== undefined) await writePasscode(file, passcode);
      let saved: ShareLink;
      try { saved = (await c.updateShare(slug, id, { ...terms, passcode }, present.revision)).share; }
      catch (error) {
        if (!passcode || file === undefined) throw error;
        const status = answer(error)?.status;
        if (status !== undefined && status < 500) { await rm(file, { force: true }); throw error; }
        throw new CliError(t("{message}\nThe server did not confirm the change. If it was saved, the passcode in {file} is the valid one.", { message: (error as Error).message, file }), undefined, { cause: error });
      }
      report(saved, { ...passcode && { passcodeFile: file, passcode: showPasscode && passcode } });
      if (passcode && !s.json()) {
        if (file !== undefined) io.out(t("The new passcode is in {file}", { file }));
        if (showPasscode) io.out(t("New passcode: {passcode}", { passcode }));
      }
    });
  reads(program.command("export")).description(t("Download the current version as a zip; prints the version id for --expected-version"))
    .argument("<slug>", undefined, identifier).option("--version-id <id>", t("export this exact authorized version"), identifier).option("-o, --out <file>", t("output file (default <slug>.zip)"))
    .addOption(new Option("--with-data", t("add the shared data as .artifact-data/snapshot.sqlite, to a new file that only you can read (default <slug>-with-data.zip); you must manage the data")).conflicts("manifest"))
    .option("--manifest", t("return the file list, version and capability declaration as JSON"))
    .addOption(new Option("--original", t("the uploaded file itself, byte for byte (default <slug> with its own ending)")).conflicts(["manifest", "withData"]))
    .action(async (slug: string, flags: { out?: string; manifest?: boolean; versionId?: string; withData?: true; original?: true }) => {
      if (flags.original) return saveOriginal(s, slug, flags);
      const { withData } = flags, c = client(!!withData);
      if (flags.manifest) {
        const body = JSON.stringify(await readable(c, () => c.exportManifest(slug, flags.versionId)), null, 2);
        return flags.out ? writeFile(flags.out, body + "\n") : out(body);
      }
      const file = flags.out ?? slug + (withData ? "-with-data.zip" : ".zip");
      const { versionId, zip } = await (withData ? exportWithData(c, slug, file, flags.versionId) : readable(c, () => c.export(slug, flags.versionId)));
      if (!withData) await writeFile(file, zip);
      emit({ slug, versionId, file, bytes: zip.byteLength, withData }, r => out(`${file} (${mb(r.bytes)}), version ${versionId}` + (withData ? t(". It holds what people entered; only you can read the file.") : "")));
    });
  const connectors = program.command("connectors").description(t("Inspect and run Live connectors"));
  const iso = (ms: number | null) => ms == null ? null : new Date(ms).toISOString();
  reads(connectors.command("status")).description(t("Show connector states, results and schedules")).argument("<slug>")
    .action(async (slug: string) => {
      emit(await client().connectorStatus(slug), ({ connectors }) => {
        if (!connectors.length) out("No Live connectors declared.");
        for (const c of connectors)
          out([c.name, c.state, c.lastResult, iso(c.lastRunAt), iso(c.nextRunAt), c.lastTrigger].filter(v => v !== null).join("\t"));
      });
    });
  connectors.command("run").description(t("Run an approved Live connector")).argument("<slug>").argument("<name>")
    .action(async (slug: string, name: string) => {
      emit(await client().runConnector(slug, name), r => out(name + " refreshed at " + r.fetchedAt));
    });
}

function managing({ io, program, emit, out, err, client, json, next }: Session) {
  function rule({ mainPolicy, readerAccess }: CommentSettings) {
    if (mainPolicy === "login") return "Everyone who can open it and is signed in may comment, except guests.";
    if (mainPolicy === "members") return "Only people whose access includes commenting may comment. Others who open it do not see the comments.";
    return readerAccess ? "Comments are off. Existing comments stay readable." : "Comments are off for readers, and they do not see existing ones. On this older artifact, editors and the people who run it still read and write comments.";
  }
  program.commands.find(command => command.name() === "comments")!
    .command("policy").description(t("Show or set who may comment on an artifact through its main link"))
    .argument("<slug>")
    .addArgument(new Argument("[policy]", t("off, login (signed-in people who can open it) or members (people whose access includes commenting)")).choices(["off", "login", "members"]))
    .option("--dry-run", t("show what would change and send nothing"))
    .addHelpText("after", t("Setting a policy separates the artifact from the sharing of its folder or your default, so later changes there no longer reach it. Who can open it stays as it is, with one exception: if its owner has become a guest account, its main link closes. Setting the present policy changes nothing. Independent links keep their own mode."))
    .action(async (slug: string, policy: CommentPolicy | undefined, { dryRun }: { dryRun?: true }) => {
      if (dryRun && !policy) usage("--dry-run needs a policy: off, login or members");
      const c = client(), present = await c.commentSettings(slug);
      if (!policy) return emit({ slug, ...present }, r => out(rule(r)));
      const changed = policy !== present.mainPolicy;
      const settings = !changed ? present : dryRun ? { ...present, mainPolicy: policy } : await c.setCommentPolicy(slug, policy);
      emit({ slug, ...settings, changed, ...changed && { before: present.mainPolicy, followsSharing: false }, dryRun }, () => {
        if (!changed) return out("Nothing changed: " + rule(settings));
        if (dryRun) {
          out("Nothing was sent. Now: " + rule(present));
          out("It would be: " + rule(settings));
        } else out(rule(settings));
        out(dryRun ? "It would no longer follow the sharing of its folder or your default. Who can open it would stay as it is, unless its owner has become a guest account: then its main link would close."
          : "It no longer follows the sharing of its folder or your default. Who can open it stays as it is, unless its owner has become a guest account: then its main link is closed now.");
      });
    });
  reads(program.command("views")).description(t("Show how often an artifact was opened in the last seven days, then who opened it and when"))
    .argument("<slug>").option("--limit <n>", t("how many of the latest opens to list (1-500, default 200)"), range(500, "limit must be an integer from 1 to 500"))
    .addHelpText("after", t("The count leaves out the people who run the artifact; the list includes them. With --json, the list also has the network address and browser of each open, as the server recorded them."))
    .action(async (slug: string, { limit = 200 }: { limit?: number }) => {
      const result = await client().views(slug, limit);
      emit({ slug, ...result }, ({ views, summary }) => {
        const { opens, uniqueViewers, windowMs } = summary;
        out(`Last ${Math.round(windowMs / 86_400_000)} days: ${opens} ${opens === 1 ? "open" : "opens"}, ${uniqueViewers} ${uniqueViewers === 1 ? "visitor" : "visitors"}. The people who run it do not count.`);
        out(views.length ? "Latest opens, your own included:" : "No opens on record.");
        for (const { viewedAt, shareId, userId, displayName, email } of views) {
          const name = displayName?.trim(), who = name && email ? `${name} (${email})` : name || email || userId || t("not signed in");
          io.out([new Date(viewedAt).toISOString(), oneLine(who), ...shareId ? [t("via link {id}", { id: shareId })] : []].join("  "));
        }
      });
      if (result.views.length === limit && limit < 500)
        err("There may be more: " + next("views --limit 500" + (json() ? " --json" : ""), slug));
    });
}

function positiveInteger(value: string) {
  const n = Number(value);
  if (/^\d+$/.test(value) && Number.isSafeInteger(n) && n > 0) return n;
  throw new InvalidArgumentError(t("expected a positive integer"));
}
type Read = { versionId?: string; as?: DataReadLevel };
type Page = Read & { limit?: number; cursor?: string };
const readOptions = (flags: Read) => ({ versionId: flags.versionId, asLevel: flags.as });
const pageOptions = (flags: Page) => ({ as_level: flags.as, limit: flags.limit, cursor: flags.cursor });

function sharedData(s: Session) {
  const { program, emit, out, err, client, source } = s;
  const data = program.command("data")
    .description(t("Inspect, write, import, export and restore shared artifact data"))
    .configureHelp({ styleTitle: title => t(title) })
    .helpOption("-h, --help", t("display help for command"))
    .helpCommand("help [command]", t("display help for command"));
  const dataVersion = (c: Command) => c.option("--version-id <id>", t("use this served content version; current rules still apply"));
  const dataReadOptions = (c: Command) => dataVersion(c)
    .addOption(new Option("--as <level>", t("narrow your data access")).choices(["view", "interact", "admin"]));
  const dataPageOptions = (c: Command) => dataReadOptions(c)
    .option("--limit <n>", t("maximum documents per page (1–1000)"), value => {
      const n = positiveInteger(value);
      if (n <= 1000) return n;
      throw new InvalidArgumentError(t("limit must be 1–1000"));
    }).option("--cursor <cursor>", t("continue the same query using its returned cursor"));
  const page = (result: DataPage) => emit(result, ({ documents, cursor }) => {
    documents.forEach(doc => out(JSON.stringify(doc)));
    if (cursor) err("Next page: --cursor " + cursor);
  });

  dataPageOptions(reads(data.command("ls")).description(t("Show visible collections or list documents in a collection"))
    .argument("<slug>").argument("[collection]"))
    .action(async (slug: string, path: string | undefined, flags: Page) => {
      const c = client(false);
      if (path !== undefined) return page(await c.dataRead(slug, { action: "list", path, ...pageOptions(flags) }, flags.versionId));
      if (flags.cursor !== undefined || flags.limit !== undefined) usage("--limit and --cursor require a collection");
      // Not every caller or server has the time of the last change. With --as it would also count what that level does not see.
      const [description, changed] = await Promise.all([c.dataDescribe(slug, readOptions(flags)), flags.as ? undefined : c.dataFreshness(slug, { versionId: flags.versionId, signal: AbortSignal.timeout(10_000) }).catch(() => undefined)]);
      emit({ ...description, updated_at: changed?.updatedAt }, r => {
        out("Generation " + r.generation);
        if (r.updated_at) out(t("Last changed: {time}", { time: when(r.updated_at) }));
        for (const row of r.collections) out(row.path + "\t" + row.count);
      });
    });
  dataReadOptions(reads(data.command("get")).description(t("Get a document and its version")).argument("<slug>").argument("<path>"))
    .action(async (slug: string, path: string, flags: Read) => {
      const result = await client(false).dataRead(slug, { action: "get", path, as_level: flags.as }, flags.versionId);
      emit(result, r => out(r.document ? JSON.stringify(r.document, null, 2) : "Document not found."));
    });
  dataPageOptions(reads(data.command("query")).description(t("Query documents within a collection")).argument("<slug>").argument("<collection>"))
    .option("--where <json>", t("JSON array of field/op/value filters"))
    .option("--order-by <field>", t("sort by one top-level field"))
    .addOption(new Option("--direction <direction>", t("sort direction (default asc)")).choices(["asc", "desc"]))
    .action(async (slug: string, path: string, flags: Page & { where?: string; orderBy?: string; direction?: "asc" | "desc" }) => {
      const { orderBy, direction, versionId } = flags;
      if (direction && !orderBy) usage("--direction requires --order-by");
      const where = flags.where === undefined ? undefined : input(() => parseJson(flags.where!, "--where"));
      if (where !== undefined && !Array.isArray(where)) usage("--where must be a JSON array.");
      const order_by = orderBy === undefined ? undefined : { field: orderBy, direction };
      page(await client(false).dataRead(slug, { action: "query", path, where: where as DataFilter[] | undefined, ...pageOptions(flags), order_by }, versionId));
    });
  type Write = { file?: string; ifVersion?: number; versionId?: string; operationKey?: string };
  dataVersion(data.command("set").description(t("Create or replace a document"))
    .argument("<slug>").argument("<path>").argument("[json]", t("JSON object, or - to read stdin")))
    .option("-f, --file <file>", t("read the JSON object from a file"))
    .option("--if-version <n>", t("required for replacement; use the document version from get"), positiveInteger)
    .option("--operation-key <key>", t("retry the same write with this receipt key (valid for 24 hours)"))
    .action(async (slug: string, path: string, json: string | undefined, flags: Write) => {
      const data = await documentArgument(s, json, flags.file), c = client();
      emit(await c.dataWrite(slug, { action: "set", path, data, if_version: flags.ifVersion }, flags), r => {
        const v = r.writes[0].version;
        out(`Saved ${path}${v === undefined ? "" : " (version " + v + ")"}, generation ${r.generation}`);
      });
    });
  dataVersion(data.command("import").description(t("Import JSONL or a JSON array using stable document IDs"))
    .argument("<slug>").argument("<collection>").argument("<file>", t("input file, or - to read stdin")))
    .requiredOption("--id-field <field>", t("top-level field to use as the document ID"))
    .action(async (slug: string, collection: string, file: string, flags: Read & { idField: string }) => {
      const c = client(), raw = await source(file);
      const rows = input(() => parseImport(raw, collection, flags.idField));
      let partly = false;
      await importData(c, slug, collection, rows, flags.versionId, result => {
        partly = result.unconfirmed_batch !== undefined && result.batches.length > 0;
        emit(result, r => {
          const summary = `${r.written} documents confirmed in ${r.batches.length} batches, ${r.unchanged} unchanged.`;
          if (r.unconfirmed_batch === undefined) return out(summary);
          err(summary);
          r.batches.forEach((b, i) => err(`Batch ${i + 1}: ${b.writes.length} documents, generation ${b.generation}.`));
          err(`Batch ${r.unconfirmed_batch} was not confirmed. Check the current data before restarting the import.`);
        });
      }).catch((error: unknown) => { throw partly ? new CliError("", EXIT.partly, { cause: error }) : error; });
    });
  dataReadOptions(reads(data.command("export")).description(t("Export readable rows as SQLite or one collection as JSON")).argument("<slug>"))
    .addOption(new Option("--format <format>", t("export format")).choices(["sqlite", "json"]).default("sqlite"))
    .option("--collection <path>", t("collection path for JSON export"))
    .option("-o, --out <file>", t("output file; defaults to <slug>-data.sqlite or stdout for JSON"))
    .action(async (slug: string, flags: Read & { format: "json" | "sqlite"; collection?: string; out?: string }) => {
      const { format, collection, versionId } = flags;
      if (format === "json" ? !collection : collection !== undefined) usage("JSON export requires --collection, and SQLite export takes no collection");
      if (format === "sqlite" && flags.out === "-") usage("Choose a file for SQLite export");
      const c = client(), options = readOptions(flags);
      let payload: Uint8Array;
      if (format === "json") {
        const text = JSON.stringify(await c.dataExport(slug, { ...options, collection: collection!, format }), null, 2);
        if (flags.out === undefined || flags.out === "-") return out(text);
        payload = Buffer.from(text + "\n");
      } else payload = await c.dataExport(slug, { ...options, format });
      const file = flags.out ?? encodeURIComponent(slug) + "-data.sqlite";
      await writeFile(file, payload, { mode: 0o600, flag: "wx" });
      emit({ slug, format, versionId, collection, file, bytes: payload.byteLength }, r => out(`${file} (${r.bytes} bytes)`));
    });
  dataReadOptions(reads(data.command("snapshots")).description(t("List retained data generations")).argument("<slug>"))
    .action(async (slug: string, flags: Read) => {
      emit(await client().dataSnapshots(slug, readOptions(flags)), r => {
        out("Current data generation: " + r.generation);
        r.snapshots.forEach(item => out(item.generation + "\t" + new Date(item.updated_at).toISOString()));
      });
    });
  dataReadOptions(data.command("restore").description(t("Replace live data with a retained generation"))
    .argument("<slug>").argument("<generation>", t("retained generation from data snapshots"), positiveInteger))
    .requiredOption("--if-generation <n>", t("current data generation from data snapshots"), positiveInteger)
    .action(async (slug: string, generation: number, flags: Read & { ifGeneration: number }) => {
      emit(await client().dataRestore(slug, generation, flags.ifGeneration, readOptions(flags)), r =>
        out(`Restored data generation ${r.restored_from} as ${r.generation}`));
    });
}

function assemble(io: Io = terminal, factory: Factory = (baseUrl, token) => new ReslopeClient({ baseUrl, token }), argv: string[] = []) {
  const s = session(io, factory, argv);
  const { program, client, emit, out } = s;
  identity(s);
  connections(s);
  publishing(s);
  linking(s);
  revisions(s);
  comparing(s);
  opening(s);
  library(s);
  reading(s);
  sharing(s);
  managing(s);
  peopleAndRoles(s);
  commentWriting(s);
  sharedData(s);
  dataWriting(s);
  uploading(s);
  signIns(s);
  notifying(s);
  administration(s);
  serverInfo(s);
  readingLinks(s);
  program.command("rename", { hidden: true }).description(t("Change a site's title")).argument("<slug>").argument("<title>")
    .action(async (slug: string, title: string) => {
      emit(await client().rename(slug, title), r => out(`Renamed ${slug} to ${r.title}`));
    });
  deleting(s);
  transferring(s);
  claiming(s);
  program.command("mcp")
    .description(t("Run a local MCP server over stdio that forwards to this server's /mcp with this CLI's credential"))
    .action(async () => {
      console.log = console.info = console.debug = (...args: unknown[]) => { process.stderr.write(format(...args) + "\n"); };
      const { serveMcp } = await import("./mcp.js");
      const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
      const { selection, unselected } = s.chosen();
      // A wrong name must not leave a relay running without the account the client asked for.
      if (unselected && program.opts().account !== undefined) throw unselected;
      const baseUrl = selection?.baseUrl ?? null, token = selection?.token ?? null;
      const baseError = unselected ? (unselected as Error).message : undefined;
      const eof = new Promise<void>(resolve => process.stdin.once("end", resolve).once("close", resolve));
      await serveMcp({ version, baseUrl, token, baseError, log: io.err }, new StdioServerTransport(), eof);
    });
  reads(program.command("skill")).description(t("Print the platform's publishing guide for agents (/for-agents.md)"))
    .action(async () => emit({ content: await client(false).skill() }, r => out(r.content)));
  settingUp(s);
  helping(s);
  return s;
}
export const buildProgram = () => assemble().program;

/** The parser takes any next word as a value. With a forgotten one, "--reason --dry-run" would lose the preview and send the change. */
function refuseSwallowedOptions(command: Command) {
  for (const option of command.options)
    if (option.required) (command as unknown as EventEmitter).prependListener("option:" + option.name(), (value: string) => {
      // Shows only the name of what follows: a secret can be joined to it.
      const word = /^(--[A-Za-z][^=\s]*|-[A-Za-z]|--$)/.exec(value)?.[0];
      if (word) usage(t("{flag} needs a value, but {word} follows it. If that is the value, write {flag}=VALUE", { flag: option.long!, word }));
    });
  command.commands.forEach(refuseSwallowedOptions);
}

export async function run(argv: string[], io: Io = terminal, makeClient?: Factory): Promise<number> {
  const { program, succeeded, failed } = assemble(io, makeClient, argv);
  refuseSwallowedOptions(program);
  try { await program.parseAsync(protectDashSlugs(argv), { from: "user" }); }
  catch (error) { return failed(error); }
  return succeeded();
}
