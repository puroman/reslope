import type { InstanceLook } from "@reslope/client";
import { shortAddress, type Found, type Problem as AddressProblem } from "@reslope/connections/check";
import type { Failure } from "@reslope/connections/sign-in";
import type { PreviewAddress } from "@reslope/contracts/browser";
import type { CommentAttachment, CommentMessage, CommentOverview, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import type { Target, Text } from "@reslope/ui/comments/core/composer";
import type { DraftStore } from "@reslope/ui/comments/core/drafts";
import type { DiscussionSource } from "@reslope/ui/comments/core/feed";
import type { LikesSource } from "@reslope/ui/comments/core/likes";
import type { ReadMark, Unread } from "@reslope/ui/comments/core/unread";
import { createContext, useContext } from "react";
import type { Send } from "@/answer";
import type { Saving } from "@/artifact-bridge";
import type { Person } from "@/comment-answers";
import type { Copy } from "@/copies";
import type { OpenCopy } from "@/copy";
import type { keepOffline } from "@/copying";
import type { createFilterPins, Part } from "@/filters";
import type { enterPasscode, isUnlocked } from "@/passcodes";
import type { loadFile } from "@/one-file";
import type { Picture } from "@/pictures";
import type { arrange, publish } from "@/publishing";

/** Why the app cannot use a server. `off`: nobody can sign in there. */
export interface Problem { problem: AddressProblem | "off"; address: string }
export type Checked = { found: Found } | Problem;

/** One account on one server. */
export interface Library {
  id: string;
  /** The server's. Two libraries can have the same one, also with the same person: see `tellApart`. */
  name: string;
  baseUrl: string;
  person: string;
  /** Empty if the server does not say it. */
  email: string;
  /** Its address has no encryption, so the app may use it only while the person allows that. */
  insecure: boolean;
  /** Nobody is signed in to it any more: the person has to sign in again before it opens. */
  expired: boolean;
}

/** Whether the app may ask its server anything now. */
export const isUsable = ({ expired, insecure }: Library, allowsHttp: boolean) => !expired && (allowsHttp || !insecure);

/** Light, dark, or what the phone has. */
export const appearances = ["system", "light", "dark"] as const;
export type Appearance = (typeof appearances)[number];

/** What all offline copies together may take, in bytes. The second one counts until the person chooses. */
export const offlineLimits = [500 * 1024 ** 2, 1024 ** 3, 2 * 1024 ** 3, 5 * 1024 ** 3] as const;

/** Where the round button of an open artifact stands. */
export interface Place {
  side: "left" | "right";
  /** As a part of the room between the highest and the lowest place, so that it fits every screen: 0 is the top. */
  height: number;
}

/** Half of an emoji: a long text is cut anywhere, and with one it cannot be part of an address. */
export const half = /[\uD800-\uDFFF]/gu;

/** What stands below a library's name in a list: whose it is, or its address if that is not enough. */
export function tellApart(library: Library, all: Library[]) {
  const { id, name, person, email, baseUrl, insecure } = library;
  const whose = email || person;
  return all.some(other => other.id !== id && other.name === name && (other.email || other.person) === whose)
    ? shortAddress({ baseUrl, allowInsecureHttp: insecure }) : whose;
}

/** The same in one line, where nothing else says which library it is. */
export const nameAmong = (library: Library, all: Library[]) =>
  all.some(({ id, name }) => id !== library.id && name === library.name) ? `${library.name}, ${tellApart(library, all)}` : library.name;

/** An account that the person has just signed out of. */
export interface Left {
  /** The library's, and whose it was if another one here has the same name. */
  name: string;
  baseUrl: string;
  /** The server has ended the sign-in too. Otherwise it may still list this phone. */
  confirmed: boolean;
}

/** Everybody who uses this phone. */
export interface Accounts {
  /** By full installation address. Updating a look leaves the account objects intact. */
  looks?: ReadonlyMap<string, InstanceLook>;
  libraries: Library[];
  /** The one on the screen. Only without any library there is none. */
  current?: Library;
  /** Different for every sign-in that brought `current` to the screen, and gone when the person switches. */
  arrival?: number;
  /** Until the person has read it. */
  left?: Left;
  /** The app could not read its list, so nobody knows who is on it. `newer`: a later version of the app has written it. */
  unreadable?: "now" | "newer";
}

/** Why nobody is signed in. `closed`: the browser went away without an answer. `no-browser`: the phone could not open one. */
export type SignInProblem = Failure | { ok: false; reason: "closed" | "no-browser" };

export interface SigningIn {
  /** Opens the system's browser and answers when the person is signed in or came back without that. Can be called again.
      The library is then in `accounts` and on the screen. */
  open(): Promise<{ ok: true } | SignInProblem>;
  /** The person gave up. It can be too late: then the library is there, but does not take the place of another one. */
  cancel(): void;
}

/** An artifact as a list shows it. Its title and names come from other people. */
export interface Artifact {
  slug: string;
  title: string;
  kind: "single" | "folder" | "document";
  /** The person's own one. */
  own: boolean;
  /** Draft, taken down, retired or superseded. */
  inactive?: boolean;
  author?: string;
  updatedAt: number;
  /** It has an official version, and that is not out of date. */
  official: boolean;
  /** The person has pinned it. */
  pinned: boolean;
  /** The page of its server that opens it: the official version if there is one, as in the browser. */
  page: string;
  /** The picture's version. Without it there is no picture. */
  cover?: string;
  /** The version of its own icon, from its `reslope.json`. Without it the app draws one from the title. */
  icon?: string;
}

/** The version that it opens with, or nothing for the newest one. */
export const versionOf = ({ page }: Pick<Artifact, "page">) => new URLSearchParams(page.split("?")[1]).get("version") ?? undefined;

/** What a picture of an artifact in a list needs. */
export type Pictured = Pick<Artifact, "slug" | "title" | "kind" | "cover">;

/** One page of a list. `offline`: there was no answer. `refused`: the server answered with something else. `gone`: the folder
    was deleted. */
export type Page<T> = {
  ok: true; pinned: T[]; items: T[]; more: boolean; gone?: boolean;
  /** All that this part of the library has. Older servers do not say it. */
  tags?: string[];
  /** The first shelf is limited. Ask for the rest without delaying the library. */
  allPins?: (signal: AbortSignal) => Promise<T[] | undefined>;
} | { ok: false; reason: "offline" | "refused" };

/** A reply or a mention that the server tells this person about. Names and texts come from other people. */
export interface Notice {
  id: string;
  createdAt: number;
  read: boolean;
  /** They were named in it. Otherwise it is a reply where they follow the discussion. */
  mentioned: boolean;
  author?: string;
  /** An agent wrote it for the author. */
  agent: boolean;
  /** Empty if there is only a picture. */
  excerpt: string;
  /** The artifact's. */
  title: string;
  /** It was written through a link that somebody shared. */
  shared?: { name?: string };
  /** The number of the version that it is about. */
  version?: number;
  /** What the picture of the artifact needs. Servers before 0.6 do not say it. */
  artifact?: Pictured;
}

/** Where a notice leads: a comment in a thread of an artifact, and the version that it was written about. */
export interface NoticeTarget { slug: string; title: string; version: string; thread: string; message: string; link?: ShareLink }

/** The discussion of one link that somebody shared, about one version. The app has only the link's id and never its key: the server lets in who has
    written or followed there, for as long as the link does. */
export interface ShareLink {
  id: string;
  /** What the server calls the artifact, and the file with which the version begins. A guest of the link may not ask for that. */
  site: string;
  file?: string;
  /** What its owner calls it. */
  name?: string;
}

/** Where the next page of notices begins. */
export interface NoticesAfter { time: number; id: string }

/** Why an artifact does not open. `missing`: it is gone, or this person may not see it. `unreachable`: there was no answer. */
export type Unopened = "missing" | "unreachable" | "problem";

/** One version of an artifact, of those that this person may read. The name comes from other people. */
export interface Version {
  id: string;
  /** Older servers do not say it. */
  number?: number;
  /** The newest one, which the artifact's plain link opens. */
  current: boolean;
  official: boolean;
  createdAt: number;
  own: boolean;
  author?: string;
}

/** Whom an artifact's link lets in. People can be invited besides, which the server does not tell a reader. */
export type Audience = SharingPolicy["audience"];

/** The comments of one artifact on its server: its own discussion or that of one share link, as the scope says. A refused question rejects with an error
    that has the HTTP `status`, one without an answer with an error that has none. Names are safe to show. Texts are as people wrote them. */
export interface CommentServer extends Pick<DiscussionSource, "access" | "list" | "thread" | "replies" | "setStatus" | "remove" | "react"> {
  /** What the server calls the artifact and the person who reads, and the file with which this version begins. */
  who(versionId: string): Promise<{ siteId: string; userId: string; filePath?: string }>;
  unread(scope: CommentScope): Promise<Unread>;
  /** Where all open threads are and who began them. An older server refuses it. */
  overview(scope: CommentScope): Promise<CommentOverview>;
  /** Records what this person has read, and gives the rest. */
  markRead(scope: CommentScope, userId: string, read: ReadMark): Promise<Unread>;
  /** Begins a thread. Like `send` it goes on when the artifact is left, and the same id gives what is there already. */
  create(target: Extract<Target, { kind: "create" }>, text: Text, requestId: string): Promise<CommentThreadDetail>;
  /** Sends a reply, or a new wording of one. It goes on when the artifact is left. The same id again gives the reply that is there already. */
  send(target: Exclude<Target, { kind: "create" }>, text: Text, requestId: string): Promise<CommentMessage>;
  /** How many people like the artifact, and whether this one does. A like goes on when the artifact is left. */
  likes: LikesSource;
  /** Who can be named there, by a part of the name. */
  people(scope: CommentScope, word: string): Promise<Person[]>;
  /** What this person has begun to write under the artifact. It is kept on this phone. */
  drafts(userId: string, siteId: string): DraftStore;
  /** An address of an attached picture on this phone, never one of a server. Nothing if it is no picture that the app shows. Rejects with 404 if the server does not have it. */
  picture(id: string, signal: AbortSignal): Promise<string | undefined>;
  /** The person chooses up to `most` pictures on the phone. One that it cannot read is missing. Not there if the app has no way to choose. */
  choose?(most: number): Promise<(Picture | undefined)[]>;
  /** Gives the server a picture for a comment there that is not written yet. `resized`: the server has made it smaller. */
  upload(scope: CommentScope, file: File, signal: AbortSignal): Promise<{ image: CommentAttachment; resized: boolean }>;
  /** Deletes a picture that no comment has. The server refuses it for any other. It goes on when the artifact is left. */
  forget(id: string): Promise<void>;
}

/** A folder in which this person has put artifacts. Everybody has their own. */
export interface Folder {
  id: string;
  name: string;
  /** How many artifacts it holds. */
  count: number;
  /** Only its owner sees them. Without a list the server keeps none. */
  tags?: string[];
}

/** A template as a list shows it. The titles and names come from other people. */
export interface TemplateCard {
  id: string;
  /** The one that it is asked for with. */
  workspace: string;
  title: string;
  description: string;
  scope: "builtin" | "personal" | "workspace";
  /** Who published the version that it was made from, and when. Servers before 0.6 say neither. */
  author?: string;
  madeAt?: number;
  /** What its picture needs. One that comes with the server has none. */
  picture: Pictured;
}

/** What a search finds. */
export type Hit = { kind: "artifact"; artifact: Artifact } | { kind: "collection"; folder: Folder } | { kind: "template"; template: TemplateCard };

/** How a list of the library is laid out: a large picture in a row, two small ones, or rows. */
export const layouts = ["large", "small", "table"] as const;
export type Layout = (typeof layouts)[number];

/** Which part of a library: one folder, what a word finds, or what a filter lets through. */
export interface Where {
  folder?: string;
  q?: string;
  part?: Exclude<Part, "recent">;
  tags?: string[];
}

/** What the person did last in a library, the newest first. */
export interface Recents {
  opened: Artifact[];
  words: string[];
}

export interface LinkedDiscussion { thread?: string; message?: string; comments?: string }

/** Everything a screen reads from or asks of the world outside it. The app fills it from the person's servers, and
    `src/samples` with sample data. A later screen adds what it needs here, and to both. */
export interface Data {
  /** Asks the server at an address as a person typed it whether the app can use it. */
  checkServer(address: string): Promise<Checked>;
  /** With the id of a library the person signs in again to exactly that one. */
  signIn(server: Found, again?: string): SigningIn;
  /** Takes the account off this phone, also without a connection. The answer is false if the phone could not do that. */
  signOut(id: string): Promise<boolean>;
  /** The person has read about `accounts.left`. */
  closeLeft(): void;
  accounts: Accounts;
  /** Tries to read `accounts` once more. */
  readAccounts(): void;
  /** Switches to another library, also for the next start. */
  openLibrary(id: string): void;
  /** The release that the library's server runs, or `undefined` if it does not say so now. */
  serverRelease(id: string): Promise<string | undefined>;
  /** One page of the library or of a part of it, the first is 0. Never throws. */
  readArtifacts(library: Library, page: number, signal: AbortSignal, where?: Where): Promise<Page<Artifact>>;
  /** What a word finds, in the server's order: artifacts, collections and templates. An older server finds only artifacts. Never throws. */
  search(library: Library, word: string, page: number, signal: AbortSignal): Promise<Page<Hit>>;
  /** All folders of the person in the library, in one page. Never throws. */
  readFolders(library: Library, signal: AbortSignal): Promise<Page<Folder>>;
  /** Gives a folder another name or other tags. `undefined` if the server has done it, otherwise why not. Never throws. */
  changeFolder(library: Library, id: string, changes: { name?: string; tags?: string[] }): Promise<Unopened | undefined>;
  /** The newest artifacts of each folder by its id, up to three. A folder that is missing has to be asked about by itself:
      older servers name none, or only those that changed last. `undefined` if there was no answer. Never throws. */
  readPiles(library: Library, signal: AbortSignal): Promise<Map<string, Artifact[]> | undefined>;
  /** What the server tells this person about, the newest first, without what they may no longer open. Never throws. */
  readNotices(library: Library, after: NoticesAfter | undefined, signal: AbortSignal): Promise<{ ok: true; items: Notice[]; next?: NoticesAfter } | { ok: false; reason: "offline" | "refused" }>;
  /** Where one leads. `missing`: the person may not open it any more. Never throws. */
  readNoticeTarget(library: Library, id: string, signal: AbortSignal): Promise<{ ok: true; target: NoticeTarget } | { ok: false; reason: Unopened }>;
  /** Tells the server that the person has read one, or all up to a time. False if it did not hear that. Never throws. */
  readNotice(library: Library, what: { id: string } | { through: number }): Promise<boolean>;
  /** Whether the person has not read something. Throws if there was no answer. */
  hasUnread(library: Library): Promise<boolean>;
  /** Pins an artifact for this person or takes the pin away. False if the server did not do it. Never throws. */
  setPinned(library: Library, artifact: Artifact, pinned: boolean): Promise<boolean>;
  /** The address of an artifact's picture if this phone has it already. */
  keptCover(library: Library, artifact: Pictured): string | undefined;
  /** Asks the server for the picture. `undefined` if there is none. Throws if there was no answer. */
  loadCover(library: Library, artifact: Pictured, signal: AbortSignal): Promise<string | undefined>;
  /** The same two for an artifact's own icon. */
  keptIcon(library: Library, artifact: Artifact): string | undefined;
  loadIcon(library: Library, artifact: Artifact, signal: AbortSignal): Promise<string | undefined>;
  /** Deletes the kept icons of everything that is not pinned any more, or not with this version. Only for a list that is whole. */
  keepIcons(library: Library, pinned: Artifact[]): void;
  recents(library: Library): Recents;
  /** The person has opened this one, or searched for this word. */
  rememberOpened(library: Library, artifact: Artifact): void;
  rememberWord(library: Library, word: string): void;
  /** Opens the artifact's page in the app. */
  openArtifact(artifact: Artifact, fromPin?: boolean): void;
  /** Collection shortcuts on this phone. Passing a list replaces the account’s earlier one. */
  collectionPins(library: Library, next?: Folder[]): Folder[];
  /** The filters in the sidebar of this phone. */
  filterPins: Pick<ReturnType<typeof createFilterPins>, "of" | "set" | "subscribe">;
  /** Opens the artifact that a link in another one names, over that one and with the same account. */
  openLinked(library: Library, artifact: Pick<Artifact, "slug" | "title"> & Partial<Pick<Artifact, "kind">>, version?: string, discussion?: LinkedDiscussion): void;
  /** Asks where the web view can load an artifact from: the newest version, or that one. With the `binding` of an earlier answer the
      page that is open goes on. Whoever has the address can open the artifact until it ends, so it stays in memory: never in a
      route, a file, a log or in what a person shares. Never throws. */
  previewAddress(library: Library, slug: string, signal: AbortSignal, known: { version?: string; binding?: string }): Promise<{ ok: true; address: PreviewAddress } | { ok: false; reason: Unopened }>;
  /** Whether the version at that address has this file. Also false if the person may not see the artifact any more, and `undefined` if the server
      does not say. Never throws. */
  findFile(library: Library, address: PreviewAddress, path: string, signal: AbortSignal): Promise<boolean | undefined>;
  /** What the phone keeps of artifacts, to open it without the server. */
  copies: {
    /** Hears of every change of what is kept, and of how far a copy is that is being made. */
    subscribe(listener: () => void): () => void;
    /** Another number after each change of what is kept. */
    turn(): number;
    /** This person's copy of an artifact. */
    find(library: Library, slug: string): Promise<Copy | undefined>;
    /** Snapshots made for the sidebar, independent of the person's offline saves. */
    pins(library: Library): Promise<Copy[]>;
    prepare(library: Library, pins: Artifact[]): Promise<void>;
    /** All of this person, the newest first. Nothing while nobody is signed in. */
    all(library: Library): Promise<Copy[]>;
    /** How many there are of an account, also while nobody is signed in to it. */
    count(account: string): number;
    /** The bytes of all copies of all accounts. */
    used(): number;
    /** Whether the server has said that it has another version. */
    outdated(copy: Copy): boolean;
    /** Nothing if the copy is damaged. */
    open(copy: Copy): OpenCopy | undefined;
    /** Goes on when the person leaves the artifact. Never throws. */
    keep: typeof keepOffline;
    /** How many bytes have come of the one that is being made now. */
    making(account: string, slug: string): number | undefined;
    stop(account: string, slug: string): void;
    /** All copies of its artifact. Throws if the phone cannot do it. */
    remove(copy: Copy): void;
  };
  /** Whether the server itself says that this person can not open the artifact any more. Then their copy is gone too. With a
      version it is only about that one, which a link can show them, and the copy stays. Never throws. */
  isGone(library: Library, slug: string, signal: AbortSignal, version?: string): Promise<boolean>;
  /** The requests of this account, for what an open artifact asks its server. */
  sendFor(library: Library): Send;
  /** The versions that this person may read, the newest first. Never throws. */
  readVersions(library: Library, slug: string, signal: AbortSignal): Promise<{ ok: true; versions: Version[] } | { ok: false; reason: Unopened }>;
  /** Who can open the artifact, and its card without the picture, or `undefined` if the server does not say it now. With a `version`
      only if the person can read that one. `passcode`: the server gives nothing before that is entered. Leaves no trace of a visit. Never throws. */
  readDetails(library: Library, slug: string, signal: AbortSignal, version?: string): Promise<{ audience?: Audience; card?: Artifact; passcode?: true } | undefined>;
  /** Opens an artifact with its passcode, for this account and until the app is closed or the server ends it. Never throws. */
  enterPasscode: typeof enterPasscode;
  /** Whether a passcode has opened it. The server can ask for it again at any time, so the phone keeps no copy. */
  isUnlocked: typeof isUnlocked;
  /** Asks nothing by itself. The signal ends what is on its way. */
  commentServer(library: Library, slug: string, signal: AbortSignal): CommentServer;
  /** Opens a page in the phone's own browser. */
  openInBrowser(baseUrl: string, page?: string): void;
  /** Opens a link that an artifact chose, in the system's sheet over the app, which shows the host. */
  /** Ends when the browser over the app is closed, or on Android as soon as it is there. */
  openLink(address: string): Promise<void>;
  /** Makes room for a file of an artifact, once the person has agreed to it. Throws if the phone has none. */
  beginSave(name: string): Saving;
  /** Loads one file of an uploaded folder with the account, once the person has agreed to it. Never throws. */
  loadFile: typeof loadFile;
  /** Publishes a file from another app, first for nobody else. After the signal it goes no further. Never throws. */
  publish: typeof publish;
  /** Puts a published artifact into its folder and lets others in, and says what did not work. Never throws. */
  arrange: typeof arrange;
  /** Opens the system's sheet to pass on a link. It changes nothing about who can open it. */
  share(title: string, address: string): void;
  /** The setting "Default layout", for the views that have none of their own. */
  layout: Layout;
  /** What the person has chosen for a view: a collection by its id, or a page. */
  layouts: Record<string, Layout>;
  /** Without a view it is the setting. */
  setLayout(layout: Layout, view?: string): void;
  /** The setting "Appearance". */
  appearance: Appearance;
  setAppearance(appearance: Appearance): void;
  /** The setting "Offline storage", one of `offlineLimits`. */
  offlineLimit: number;
  setOfflineLimit(bytes: number): void;
  controlsPlace: Place;
  setControlsPlace(place: Place): void;
  /** The setting "Allow unencrypted servers". */
  allowsHttp: boolean;
  setAllowsHttp(on: boolean): void;
  /** The update over the air that runs now, by when it was made, and whether a newer one waits for a restart. */
  appUpdate: { made?: Date; ready: boolean };
  /** Starts the app anew, with the update that waits. */
  restart(): void;
}

const Context = createContext<Data | null>(null);

export const DataProvider = Context.Provider;

export function useData(): Data {
  const data = useContext(Context);
  if (!data) throw new Error("A screen needs a DataProvider around it");
  return data;
}
