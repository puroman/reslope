import type { CommandLine } from "../command-line";
import type { InstanceLook } from "@reslope/client";
import { names, type Access, type Agent } from "../agents/names";
import type { Problem } from "../servers/check";
import type { Choice, LocalState } from "../local/watch";
import type { MoveView, Word } from "../links/moves";
import type { Act } from "./move";
import type { Entry } from "../servers/list";
import type { SigningIn } from "../sign-in/flow";
import type { Unread } from "../unread";
import type { Updates } from "../updates";

export type Screen = "add" | "servers" | "sign-in";
/** What the main process can ask the app's own view for: a screen, the part of Settings that connects agents, the one that adds a server for a Send, the other accounts of the server, the question before a sign-out of this account, the next part of the window for the keyboard, the button of what the reader has just closed, the question before something unfinished is lost, or no screen. */
export type Show = Screen | "agents" | "add-to-send" | "switch-account" | "next-part" | { signOut: string } | { reader: ReaderAct } | Leaving | null;
/** What would end something unfinished, and with a quit the ids of the servers whose pages hold it. */
export type Leaving = { what: "reload" | "leave" | "quit"; from: string[] };
/** A link from the browser: the artifact, its server, and the accounts that can open it. */
export interface Offer { address: string; server: string; accounts: string[]; shortcut?: boolean }

/**
 * Why the interface for a server cannot be shown: it is still opening, the server gave no answer, the page's process ended, the person signed out,
 * the server ended the sign-in, or it cannot be used right now. `too-new` is a server that needs a newer app.
 * `here` is the library on this computer while it does not run, and `State.here` says why.
 */
export type Trouble = "loading" | "down" | "ended" | "signed-out" | "expired" | "busy" | "too-old" | "too-new" | "storage" | "here";

/** An account, as far as the app knows. `signedIn` is missing where nobody has one, `expired` says that a sign-in ended without the person, and `unread` is missing until the server has said it. */
export type Account = Entry & { look?: InstanceLook; signedIn?: boolean; expired?: boolean; unread?: Unread };

/** Whether the page on the screen has its sidebar open. Null if it has none, or does not answer. */
export type Sidebar = "open" | "closed" | null;

/** What the person has chosen in the interface. */
export type Theme = "system" | "light" | "dark";

/** What the page says about the open artifact, as `ReaderState` in apps/web/src/desktop/reader-panel.ts has it. Besides the name, codes and numbers only, so no page can write into the strip. */
export interface Reader {
  /** The name of the artifact. An older server does not say it. */
  title?: string;
  /** Null for a person who has no comments here. The button works only when they are `ready`. */
  comments: { open: number | null; unread: number; ready: boolean } | null;
  share: boolean;
  /** False when the menu would be empty. An older server does not say it. */
  more?: false;
  /** What a reader has to know about this version. */
  word: "older" | "draft" | "retired" | null;
  /** What is open over the artifact. With a dialog, only the way back works. */
  open: "comments" | "share" | "more" | "dialog" | null;
  /** Where the menu stands below the strip, and while it closes, when the last of it goes, as `Date.now()` counts. */
  tab: { left: number; width: number; gone?: number } | null;
  /** Goes up each time that the page gives the keyboard back. */
  home: number;
  /** The artifact has the whole window, so the strip goes. The page has the way back. */
  full?: true;
}
export type ReaderAct = "back" | "comments" | "share" | "more" | "full";
/** The page on the screen is one for an artifact. `at` is another number on each page, `said` is missing until an artifact shows, `silent` says that the page does not answer, and `copies` how the artifact and the one on a server are. */
export interface Reading { at: number; said?: Reader; silent: boolean; copies?: Word }

/** The data folder and the connected agents if there is a library, in bytes what it takes and what is free on its disk, as far as the system tells, and whether the app opens when the person logs in. macOS can want their approval first. Elsewhere the app cannot do it. */
export interface LibraryFacts { folder?: string; used?: number; free?: number; login?: "on" | "off" | "approval"; agents?: Access[] }

export interface State {
  /** Counts up, because Electron can deliver an older state after a newer one. */
  number: number;
  servers: Account[];
  /** About the page of the current server. */
  trouble: Trouble | null;
  /** With `down`: the error that the server answered with, if it did. */
  status?: number;
  sidebar: Sidebar;
  /** The library runs to the top of the window. Over an open sidebar the strip is its first two rows, and else the start of the page's own bar. */
  rail?: "open" | "closed";
  /** How large the page of the library is drawn. What stands on its sidebar and in its bar has the same measure. */
  zoom?: number;
  /** In a narrow window the sidebar moves over the page and back, and its first two rows with it. */
  slide?: "in" | "out";
  /** The theme of the page on the screen, which the strip and the app's own screens share. */
  theme: Theme;
  /** The background of the artifact on the screen as `#rrggbb`, which the strip takes. Missing if there is none, or if it is not known. */
  color?: string;
  /** In place of the sidebar's button, the strip has the reader's buttons. */
  reader?: Reading;
  signingIn: SigningIn<InstanceLook> | null;
  /** The file that keeps the list of servers was damaged and set aside. */
  damaged: boolean;
  /** When the server on the screen takes requests again, if it is busy and said so. */
  busyUntil?: number;
  mac: boolean;
  /** How the library on this computer is, if the app has one. */
  here?: Exclude<LocalState, { is: "running" }> | { is: "running"; since: number };
  /** What the app knows about newer versions of itself. Missing where nothing can look for them. */
  updates?: Updates;
  /** The window about Get and Send of one artifact, while it is open. */
  move?: MoveView;
}

/** Everything that the app's own view can ask for. Server views have none of this. */
export interface Calls {
  state(): Promise<State>;
  /** Puts the app's own view above the server, for a menu or a screen, or back below it. */
  cover(on: boolean): Promise<void>;
  /** The person has read the question about something unfinished, and goes on or stays. */
  leave(what: Leaving["what"], goes: boolean): Promise<void>;
  /** Opens the artifact of a link from the browser with this account. Without one it opens after the sign-in to its server, unless that is stopped. */
  openLink(address: string, id: string): Promise<void>;
  open(id: string): Promise<void>;
  /** Opens or closes the sidebar of the page on the screen. */
  toggleSidebar(): Promise<void>;
  /** Presses a button of the reader: whether it should be open, where the buttons begin in the strip, and `at` of the state that it was drawn for. */
  readerAct(act: ReaderAct, on: boolean, x: number, at: number): Promise<void>;
  /** Opens the menu of the app, which has no bar of its own in the window. Not on macOS, where the system shows it. */
  openMenu(): Promise<void>;
  /** Asks the address whether it is a Reslope server. Nothing is added yet. */
  check(address: string, allowInsecureHttp: boolean): Promise<{ name: string; signIn: boolean } | { problem: Problem; address: string; release?: string; status?: number }>;
  /** Signs in to the server that the last check found, which adds it. A server without any sign-in is added at once. */
  add(): Promise<void>;
  remove(id: string): Promise<void>;
  /** Asks the current server again. False if it still cannot be used. */
  retry(): Promise<boolean>;
  /** Shows the log of the library on this computer in its folder. */
  showLog(): Promise<void>;
  /** What Settings says about the library on this computer. Null if the app cannot have one. */
  library(): Promise<LibraryFacts | null>;
  /** Starts the library on this computer again, also while it runs. */
  restart(): Promise<void>;
  /** The same with what the person has chosen about the copy of its database from before an update. */
  startWith(choice: Choice): Promise<void>;
  /** Opens the page with the version of the app that made the copy, in the browser. */
  getVersionBefore(): Promise<void>;
  showFolder(): Promise<void>;
  /** Gives an agent full access to the library on this computer. Fails if the library does not run. */
  connectAgent(agent: Agent): Promise<void>;
  /** Ends that. If it fails, the agent still has the access. */
  disconnectAgent(agent: Agent): Promise<void>;
  /** Copies what connects the agent. */
  copyForAgent(agent: Agent): Promise<void>;
  /** Whether the app looks for a newer version by itself. */
  lookByItself(on: boolean): Promise<void>;
  lookForUpdate(): Promise<void>;
  /** Restarts the app with the version that it has downloaded, or opens the page of the version that it has found or could not download. */
  getUpdate(): Promise<void>;
  openAtLogin(on: boolean): Promise<void>;
  /** How the command `reslope` of the app is. Null for an app from the source, which has none. */
  commandLine(): Promise<CommandLine | null>;
  turnCommandLine(on: boolean): Promise<void>;
  /** Puts it where all terminals look. macOS asks for a password first. */
  shareCommandLine(): Promise<void>;
  /** Opens the system's own settings for what starts with it. */
  approveLogin(): Promise<void>;
  /** Signs in to an account that is in the list. */
  signIn(id: string): Promise<void>;
  /** Signs in to the server of this connection as somebody who is not signed in there yet. */
  addAccount(id: string): Promise<void>;
  /** Ends the sign-in of an account, which stays in the list. */
  signOut(id: string): Promise<void>;
  /** Starts the sign-in on the screen from the beginning. */
  signInAgain(): Promise<void>;
  /** Opens the browser again for the sign-in on the screen. */
  openBrowser(): Promise<void>;
  /** Copies the address that the browser opens. */
  /** False if the app waits for the browser no more. */
  copyAddress(): Promise<boolean>;
  /** Ends the sign-in on the screen. Nothing listens for the browser any more. */
  stopSignIn(): Promise<void>;
  /** Presses in the window about Get and Send. `value` is the account of a move, or the row for "pick", and otherwise empty. `state` and `seen` are what the button of a move was drawn for: the state, and with a choice also the version of the server, or the version here that is skipped. `here` is the newest version from here that the window counted. */
  move(act: Act, value: string, state: string, seen: string, here: string): Promise<void>;
}

const acts: readonly Act[] = ["first-get", "new", "send", "get", "keep", "take", "skip", "mine", "here", "stop", "compare", "pick", "split", "open", "file", "close"];

export interface Bridge extends Calls {
  onState(listener: (state: State) => void): void;
  /** The menu bar or a number key asks for a screen, or for the server itself. The server on the screen can ask for its other accounts. */
  onShow(listener: (screen: Show) => void): void;
  /** A link from the browser. The view knows what is on the screen, so it alone decides whether the link opens. */
  onLink(listener: (link: Offer) => void): void;
}

const id = (value: unknown) => typeof value === "string" && value.length <= 100;
const agent = (value: unknown) => names.includes(value as Agent);
const address = (value: unknown) => typeof value === "string" && value.length <= 2000;
const flag = (value: unknown) => typeof value === "boolean";
const distance = (value: unknown) => Number.isInteger(value) && Math.abs(value as number) < 100_000;

/** The calls that exist, with a check for each argument. The preload script and the main process both follow this list. */
export const calls: { [Name in keyof Calls]: ((value: unknown) => boolean)[] } = {
  state: [], cover: [flag], leave: [value => ["reload", "leave", "quit"].includes(value as string), flag], openLink: [address, id], open: [id], toggleSidebar: [], readerAct: [value => ["back", "comments", "share", "more", "full"].includes(value as string), flag, distance, value => Number.isSafeInteger(value)], openMenu: [], check: [address, flag],
  add: [], remove: [id], retry: [], showLog: [], library: [], restart: [], startWith: [value => value === "no-copy" || value === "put-back"], getVersionBefore: [], showFolder: [], connectAgent: [agent], disconnectAgent: [agent], copyForAgent: [agent], lookByItself: [flag], lookForUpdate: [], getUpdate: [], openAtLogin: [flag], commandLine: [], turnCommandLine: [flag], shareCommandLine: [], approveLogin: [], signIn: [id], addAccount: [id], signOut: [id], signInAgain: [], openBrowser: [], copyAddress: [], stopSignIn: [],
  move: [value => acts.includes(value as Act), id, id, id, id],
};

export function validArguments(name: keyof Calls, values: unknown[]) {
  const checks = calls[name];
  return values.length === checks.length && checks.every((check, index) => check(values[index]));
}
