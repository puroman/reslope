/** What `setup.mjs` puts in place of the phone. */
declare const announced: string[];
declare const phone: {
  files: Map<string, string>;
  fetch: (address: string, init: RequestInit) => Promise<Response>;
  /** There is no space left: a file gets only the first character. */
  full?: boolean;
  /** What is free on the disk, in bytes. */
  space?: number;
  /** No folder can be deleted now. */
  stuck?: boolean;
  /** The app may not read or write its files now. Those that are there seem to be missing. */
  unreadable?: boolean;
  /** The files that seem to be missing, although the app can write them. */
  unseen?: RegExp;
  /** The app is ended in the middle of moving a file, or before a folder has moved. */
  ends?: boolean;
  /** The folders that an iPhone's backup leaves out. */
  leftOut: string[];
  /** The secure store by name, and whether it refuses everything. */
  secrets: Map<string, { value: string; keychainAccessible?: string }>;
  locked?: boolean;
  /** An iPhone's sheet is closed and still slides away. */
  slides?: boolean;
  /** What the system does to close the browser that the app has opened over itself. Without one it refuses. */
  dismiss: () => void | Promise<void>;
  /** What the system's browser does with an address. */
  browser: (address: string, returnAddress: string, options?: { createTask?: boolean }) => Promise<{ type: string; url?: string }>;
  /** Android's question for a place, and the iPhone's sheet. */
  place: (action: string, params: { type: string; extra: Record<string, string> }) => Promise<{ resultCode: number; data?: string }>;
  sheet: (content: { url: string }) => Promise<{ action: string }>;
  /** The app's modules that a build can lack, by name. */
  native: Record<string, object>;
  /** Where the app's own pages wanted to go, for example "navigate /settings". */
  went: string[];
};
/** The theme the app asked for last, if it did, and the one that what lies behind the pages was made for. */
declare const theme: { variables?: Record<"light" | "dark", Record<string, string>>; asked?: string; behind?: string; dark?: boolean };
/** The web view of the library: what it was told last, and how many there were. */
declare const webView: { told: import("react-native-webview").WebViewProps; made: number; scripts: string[] };
/** What the two lists of a library were given last. */
declare const lists: Record<"list" | "shelf", import("react-native").FlatListProps<{ slug: string }>>;
/** The menu of each card on the screen, by what a screen reader says of the card. */
declare let cardMenus: Record<string, Record<string, () => void>>;
/** What a screen reader can do with each card on the screen, by what it says of the card. */
declare const cardActions: Record<string, { names: string[]; choose: (name: string) => void }>;
/** The iPhone's search field on the page: what it was given last, and what the app told it. */
declare const searchBar: import("react-native-screens").SearchBarProps & { told: string[] };
/** How large each view is that asks. */
declare let viewSize: { x?: number; y?: number; width: number; height: number; content?: number; named?: Record<string, { y: number; height: number }> };
/** VoiceOver's own gesture for back, if the page takes it. */
declare const voiceOverBack: (() => void) | undefined;
/** Whether a screen reader is on, who waits to hear that, and the button it was sent to last. */
declare const screenReader: { on: boolean; told?: (on: boolean) => void; at?: string };
/** What waits for Android's way back. */
declare const wayBack: (() => boolean)[];
declare const keyboard: Record<string, ((event: { endCoordinates: { height: number; screenY: number } }) => void) | undefined>;
/** The last header with a color of its own. */
declare const header: { options?: Record<string, unknown> };
/** How the clock and Android's buttons are drawn now. */
declare const bars: { clock?: string; buttons?: string; /** Android's sheet has its own. */ sheet?: { clock?: string; buttons?: string }; /** What a full picture asked for in its window. */ picture?: string };
/** Which way each screen of the app may turn, by its route, and `all` the others. */
declare const orientations: Record<string, string | undefined>;
/** Puts other exports in the place of a file's, named as from this folder. */
declare const replaceFile: (path: string, exports: object) => void;
/** What each button that marks a finger on it was given last, by its name. */
declare const pressables: Record<string, { onPressIn: () => void; onPress: () => void }>;
/** What can be read on the screen, without what is there but hidden from everybody. */
declare const readable: () => string;
/** What the drag of the controls hears. */
declare const finger: Partial<Record<"onBegin" | "onActivate" | "onUpdate" | "onTouchesUp" | "onFinalize", (event: { absoluteX: number; absoluteY: number; changedTouches: { absoluteX: number; absoluteY: number }[] }) => void>> & { minDistance?: number; enabled?: boolean };
/** Whether the phone has "Reduce Motion", and how many movements the app has begun. */
declare const stillness: { on: boolean; moves: number; fades: number; short: number };

/** What `expo-updates` says, and how often the app was started anew. */
declare const updates: { currentlyRunning: { isEmbeddedLaunch: boolean; createdAt?: Date }; isUpdatePending: boolean; restarts: number };
