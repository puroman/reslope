/** An address in place of a slug, and `--passcode-file`: for the commands that only read one artifact. */
import { createReadStream } from "node:fs";
import type { Command } from "commander";
import type { Session } from "./cli.js";
import type { LinkMode, PasscodeProof, ReslopeClient, SharedArtifact } from "./client.js";
import { matches } from "./connections/server.js";
import { t } from "./i18n.js";
import { inPlace } from "./link.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";

/** The one place that says which commands these are. A command that can also write is not one of them. */
const READS = new Set(["info", "read", "outline", "grep", "export", "open", "pull", "status", "likes", "activity", "versions list", "versions diff", "versions wait",
  "comments list", "comments summary", "comments unread", "comments read", "comments context", "comments handoff", "comments image", "data ls", "data get", "data query", "data profiles"]);

/** What this call opens. It stays in memory: nothing here is stored or printed, except `link` and `notice`. */
export interface Opened {
  /** The value of --passcode-file. */
  file?: string; passcode?: string; proof?: PasscodeProof; token?: string; slug?: string;
  /** The proof that `claim` sends. */
  claimed?: string;
  /** The version that the address of the main link names. */
  version?: string;
  /** Only when the call names an address. The main link does not say itself what it allows. */
  link?: { kind: "main" | "separate"; allows?: LinkMode };
  notice?: string;
}

/** The words of a command, without the name of the program. */
export function wordsOf(action: Command) {
  const words: string[] = [];
  for (let command = action; command.parent; command = command.parent) words.unshift(command.name());
  return words.join(" ");
}

const isAddress = (value: unknown): value is string => typeof value === "string" && /^https?:/i.test(value);
/** Messages never repeat the address: whoever has the one of a separate link may open it. */
function parse(base: string, address: string): { slug?: string; token?: string; version?: string } {
  const url = URL.parse(address);
  if (!url || !matches(base, url.href)) usage("This address is not on the server of this call, so nothing was sent. Name its server with --base or --account.");
  const [, place, name] = /^\/([sv])\/([^/]+)\/?$/.exec(url.pathname.slice(new URL(base).pathname.replace(/\/$/, "").length)) ?? [];
  if (!name || !/^[\w-]+$/.test(name)) usage("This is not the address of an artifact (/s/ and its slug) or of a separate link (/v/ and its token), so nothing was sent.");
  return { ...place === "s" ? { slug: name } : { token: name }, version: url.searchParams.get("version") || undefined };
}

/** As the server takes it: one word, without the space and the line end around it. Its name is not repeated, because it could be the passcode by mistake. */
async function readPasscode({ io }: Session, file: string) {
  let text = "";
  try {
    if (file === "-") text = await io.stdin();
    else for await (const part of createReadStream(file, { encoding: "utf8", end: 4096 })) text += part;
  } catch { usage("The file of --passcode-file cannot be read, so nothing was sent."); }
  const passcode = text.trim();
  if (!passcode) usage("The file of --passcode-file is empty, so nothing was sent.");
  if (!/^\S{1,256}$/.test(passcode)) usage("The file of --passcode-file has to hold the passcode and nothing else, so nothing was sent.");
  return passcode;
}

export function appInvitationToken(base: string, address: string) {
  const { token, version } = parse(base, address);
  if (!token || version) usage("Use the app invitation address on this server.");
  return token;
}

const gone = () => new CliError("This link opens nothing. It was ended, has expired or is not complete, or the artifact or this version is not there any more. Ask the person who shared it.", EXIT.failed, { code: "link_unavailable" });
const signIn = (cause?: unknown) => new CliError("This link opens only for people who are signed in.", EXIT.signIn, { cause, code: "sign_in_required", denied: true });
const otherAccount = (cause?: unknown) => new CliError("This link does not open for the account of this call. It is for other people. Use another account with --account, or ask the person who shared it.", EXIT.failed, { cause, code: "other_account", denied: true });
const asksPasscode = ({ proof }: Opened, cause?: unknown) => new CliError(proof ? "The server accepted the passcode and then asked for one again, so it was replaced or stopped meanwhile. It was not tried again. Ask for the new passcode."
  : "This link needs a passcode. Write it into a file and add --passcode-file FILE, or --passcode-file - to read it from standard input.", EXIT.failed, { cause, code: "passcode_required", denied: true });

/** Sends the passcode once, because guesses are limited. */
async function enter({ opened, client }: Session, place: { slug: string } | { token: string }) {
  try { opened.proof = await client(false).unlock(place); }
  catch (cause) {
    const refused = answer(cause);
    if (refused?.status === 403) throw new CliError("The server does not accept this passcode. It was sent once and is not tried again, because guesses are limited.", EXIT.failed, { code: "wrong_passcode" });
    if (refused?.status === 404) throw gone();
    if (refused?.status === 429) throw new CliError(t("Too many passcodes were tried here. This one was not checked. Wait {n} seconds before the next try.", { n: Math.ceil((refused.retryAfter ?? 60_000) / 1000) }), EXIT.failed, { code: "rate_limited" });
    throw cause;
  }
}
const unused = (opened: Opened) => { if (opened.passcode && !opened.proof) opened.notice = t("The server did not ask for a passcode here, so the one you gave was not used."); };

/** What a separate link opens. With a passcode, only after the server has accepted it. */
async function openShare(session: Session, token: string, version?: string) {
  const { opened, client } = session;
  opened.token = token;
  const look = () => client(false).shared(token, version).catch((error: unknown): SharedArtifact => {
    if (answer(error)?.status !== 404) throw error;
    throw new CliError("This server is too old to say what a separate link opens. Use the slug of the artifact, and set RESLOPE_SHARE_TOKEN to the last part of the address.", EXIT.failed, { code: "not_supported" });
  });
  let found = await look();
  if (found.kind === "passcode" && opened.passcode) {
    await enter(session, { token });
    found = await look();
  }
  if (found.kind === "passcode") throw asksPasscode(opened);
  if (found.kind === "login") throw signIn();
  if (found.kind === "forbidden") throw otherAccount();
  if (found.kind === "gone") throw gone();
  if (found.kind === "blocked") throw new CliError("This server does not allow sign-in with the invited address.");
  if (found.kind === "invitation") throw new CliError("This is an app invitation. Open it in a browser or run reslope access app join ADDRESS.");
  // The slug also names files here.
  if (found.kind !== "read" || !/^[\w-]+$/.test(found.slug ?? "")) throw new CliError("The server did not say what this link opens.");
  unused(opened);
  opened.proof?.for.push(found.slug!);
  return { slug: found.slug!, mode: found.mode };
}

/** Before an artifact is read by its slug: shows the server the passcode, if this call has one. */
export async function unlock(session: Session, slug: string) {
  const { opened, context } = session, { shareToken } = context();
  opened.slug = slug;
  if (opened.file === undefined) return;
  opened.passcode = await readPasscode(session, opened.file);
  if (shareToken) {
    if ((await openShare(session, shareToken)).slug !== slug) usage("The share token of this call is for another artifact.");
    return;
  }
  await enter(session, { slug });
  unused(opened);
}

export function readingLinks(session: Session) {
  const { program, opened, base } = session;
  for (const words of READS) {
    const command = words.split(" ").reduce<Command>((group, name) => group.commands.find(row => row.name() === name)!, program);
    command.option("--passcode-file <file>", t("read through a passcode: the file that holds it, or - for standard input"));
    if (words !== "status") command.addHelpText("after", t("In place of the slug, it takes the address of the artifact (/s/) or of a separate link (/v/) on this server."));
  }
  program.hook("preAction", async (_, action) => {
    const command = wordsOf(action), at = action.registeredArguments.findIndex(row => row.name() === "slug"), given = [action.processedArgs[at]].flat(), address = given.find(isAddress);
    if (action.registeredArguments[0]?.name() === "dir" && isAddress(action.processedArgs[0])) usage(t("reslope {command} takes a folder and no address, so nothing was sent.", { command }));
    if (!READS.has(command)) {
      const { update, replacement } = action.opts<{ update?: unknown; replacement?: unknown }>();
      if ([update, replacement].some(isAddress)) usage("--update and --replacement take a slug and no address, so nothing was sent. reslope info ADDRESS shows the slug.");
      if (address) usage(t("reslope {command} takes a slug and no address, so nothing was sent. reslope info ADDRESS shows the slug.", { command }));
      return;
    }
    const { passcodeFile, versionId } = action.opts<{ passcodeFile?: string; versionId?: string }>(), [slug] = given as (string | undefined)[];
    opened.file = passcodeFile;
    // Some commands send the server every option they get.
    action.setOptionValue("passcodeFile", undefined);
    if (!address) {
      // A linked folder names its artifact and server itself, so that comes later.
      if (slug !== undefined && !(command === "pull" && action.processedArgs[1] === undefined && await inPlace(slug))) await unlock(session, slug);
      return;
    }
    const { slug: named, token, version } = parse(base(), address), { shareToken } = program.opts<{ shareToken?: string }>();
    if (version !== undefined) {
      if (!action.options.some(row => row.attributeName() === "versionId")) usage(t("reslope {command} does not read a chosen version. Leave out ?version= in the address.", { command }));
      if (versionId !== undefined && versionId !== version) usage("The address and --version-id name different versions.");
      action.setOptionValue("versionId", version);
    }
    if (shareToken !== undefined && shareToken !== token) usage("The address and --share-token name different links.");
    if (token === undefined) {
      opened.link = { kind: "main" };
      opened.version = version;
      action.processedArgs[at] = named;
      return unlock(session, named!);
    }
    if (passcodeFile !== undefined) opened.passcode = await readPasscode(session, passcodeFile);
    const found = await openShare(session, token, version);
    opened.link = { kind: "separate", allows: found.mode };
    action.processedArgs[at] = opened.slug = found.slug;
  });
}

/** Asks the server once what is missing, after it refused to show an artifact. Without a clear answer the error stays as it is. */
export async function missing(error: unknown, c: ReslopeClient | undefined, command: string, { opened, context }: Pick<Session, "opened" | "context">) {
  const { slug, link, version } = opened, { shareToken } = context(), refused = answer(error);
  if (!c || slug === undefined || !refused || !READS.has(command) || !describe(error).denied) return error;
  if (shareToken) {
    const kind = (await c.shared(shareToken, undefined, true).catch(() => undefined))?.kind;
    return kind === "passcode" ? asksPasscode(opened, error) : kind === "gone" && link ? gone() : error;
  }
  const refusal = await c.reader(slug, version).then(() => undefined, answer), code = refusal?.code;
  if (code === "main_passcode_required") return asksPasscode(opened, error);
  if (!link || !refusal) return error;
  if (code === "reader_forbidden") return c.authenticated ? otherAccount(error) : signIn(error);
  return refusal.status === 404 ? gone() : error;
}

/** For `info ADDRESS`: which link this is, and what it lets this caller do. Null if the server does not say. */
export async function linkRights(c: ReslopeClient, { slug, link }: Opened, versionId: string) {
  if (!link) return;
  const mode = link.kind === "separate" ? link.allows ?? null : undefined;
  if (mode === null || mode === "view" || mode && !c.authenticated) return { ...link, allows: mode, signInFirst: mode !== "view" && !c.authenticated };
  // The link may allow more than this account or its sign-in, for example one that may only read.
  const talking = async () => c.commentPermissions(slug!, versionId, mode && ((await c.listComments(slug!, { limit: 1 })).scope as { entry: { shareId?: string } }).entry.shareId);
  const [reader, talk] = await Promise.all([c.reader(slug!, versionId).catch(() => undefined), talking().catch(() => undefined)]);
  const allows: LinkMode | null = reader?.permissions?.canEditContent && mode !== "comment" ? "edit" : talk?.canCreate ? "comment" : reader?.permissions && talk ? "view" : null;
  return { ...link, allows, signInFirst: false };
}
