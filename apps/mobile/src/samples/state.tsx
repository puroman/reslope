import { useLibraryLook } from "@/theme";
import looks from "./server-looks.json";
import { ArtifactApiError, instanceLook } from "@reslope/client";
import { Directory, File, Paths } from "expo-file-system";
import { Link, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { LogBox, Platform, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Uniwind } from "uniwind";
import { openCopy } from "@/copy";
import { DataProvider, useData, type Appearance, type CommentServer, type Data, type Folder, type Library as Shown, type Notice, type Problem, type Unopened } from "@/data";
import { ArtifactView } from "@/parts/artifact-view";
import { Button } from "@/parts/button";
import { addresses, texts, wrongLinks } from "@/samples/comment-links";
import { library, notices, sampleData, servers, studio, team } from "@/samples/data";
import { begunComments, lostPicture, sampleComments, samplePicture } from "@/samples/comments";
import { TemplateSample } from "@/samples/templates";
import { Hostile } from "@/samples/hostile";
import { useMarker } from "@/samples/marker";
import { AllEmoji, Reader } from "@/samples/over";
import { HeaderAndIcons } from "@/samples/parts";
import { Account } from "@/screens/account";
import { ArtifactPage } from "@/screens/artifact";
import { FolderPage } from "@/screens/folder";
import { Library } from "@/screens/library";
import { License, LicenseList } from "@/screens/licenses";
import { NewArtifact } from "@/screens/new-artifact";
import { Mail } from "@/screens/mail";
import { Notifications } from "@/screens/notifications";
import { Offline } from "@/screens/offline";
import { OpenLibrary } from "@/screens/open-library";
import { Settings } from "@/screens/settings";
import { SignIn } from "@/screens/sign-in";
import { SignInWaiting } from "@/screens/sign-in-waiting";
import { Unreadable } from "@/screens/unreadable";
import type { Share } from "@/shares";

/** The first screen after an answer that the app cannot use the server. */
const refused = (problem: Problem["problem"], address: string) => <OpenLibrary initialAddress={address} initialProblem={{ problem, address }} />;

/** The person came back from the browser without being signed in. */
const waiting = (reason: "closed" | "declined" | "offline") => <SignInWaiting address={servers.team.host} problem={{ ok: false, reason }} onOpen={() => {}} onCancel={() => {}} />;

/** The library that is open, as the first page shows it. */
function Current({ signedIn, searchFor, collections }: { signedIn?: boolean; searchFor?: string; collections?: boolean }) {
  const { current } = useData().accounts;
  const [adding, setAdding] = useState(false);
  useLibraryLook(adding ? undefined : current);
  if (adding) return <SignIn adding={{ onCancel: () => setAdding(false), onSignedIn: () => setAdding(false) }} />;
  return <Library key={current!.id} library={current!} signedIn={signedIn} searchFor={searchFor} initialCollections={collections} onAddServer={() => setAdding(true)} onAccount={() => {}} onSettings={() => {}} onNotifications={() => {}} onTemplate={() => {}} onFolder={() => {}} onOffline={() => {}} onCopy={() => {}} />;
}

/** What opens search: the field of an iPhone, Android's button. */
const search = Platform.OS === "ios" ? "Search Team" : "Search";

/** An Android dialog hides the page with its id, so this one opens after a tap. */
function Leaving() {
  const [left, setLeft] = useState(false);
  return left ? <Current /> : <View className="flex-1 justify-center px-7"><Button label="Sign out" onPress={() => setLeft(true)} /></View>;
}

const only = (library: Shown) => ({ libraries: [library], current: library });
const expired = { accounts: only({ ...team, expired: true }), copies: { ...sampleData.copies, count: () => 0 } };
const two = { accounts: { libraries: [team, studio], current: team } };
const custom = { accounts: { ...two.accounts, looks: new Map([
  [team.baseUrl, instanceLook(looks.team)], [studio.baseUrl, instanceLook(looks.studio)],
]) } };
/** Not in the prototype. */
const long = { accounts: only({ ...team, name: "Harbour Print and Northwind Supplies, shared library" }) };

/** The rules for links in comments, tried on the engine of this phone. */
function CommentLinks() {
  const { top } = useSafeAreaInsets(), wrong = wrongLinks();
  return (
    <ScrollView contentContainerClassName="px-5" contentContainerStyle={{ paddingTop: top + 24 }}>
      <Text accessibilityRole="header" className="text-xl font-semibold text-foreground">{`${addresses.length + texts.length} cases, ${wrong.length} wrong`}</Text>
      {wrong.map(line => <Text key={line} className="mt-3 text-base text-foreground">{line}</Text>)}
    </ScrollView>
  );
}

const never = new Promise<never>(() => {});
/** `scripts/shots.mjs` serves the page. */
const served = "http://127.0.0.1:47811/api/preview/sample/";
const report = (version?: string, kind?: string) => <ArtifactPage library={team} slug="q3-revenue-review" title="Q3 revenue review" kind={kind} version={version} onCopies={() => {}} onBack={() => {}} onLeave={() => {}} />;
const artifact = report();
const unopened = (reason: Unopened) => ({ screen: artifact, data: { previewAddress: async () => ({ ok: false as const, reason }) } });
const asksPasscode: Partial<Data> = { ...unopened("missing").data, readDetails: async () => ({ passcode: true }) };
const preview = (url: string, uses?: string[]): Partial<Data> => ({ previewAddress: async (_library, _slug, _signal, { version = "v4" }) => ({ ok: true, address: { url, versionId: version, binding: "sample", expiresAt: Date.now() + 1_800_000, uses } }) });

const copied = `<!doctype html><meta name="viewport" content="width=device-width"><style>:root { color-scheme: light dark; } body { margin: 72px 20px; font: 16px/24px system-ui; }</style>
<h1>Q3 revenue review</h1><p>Net revenue closed at $4.82M, 9% above plan.</p>`;
/** The server is away, and the phone has a copy: a real one, as the web view takes it from the disk. */
const kept: Partial<Data> = { ...unopened("unreachable").data, copies: { ...sampleData.copies,
  find: async () => ({ account: team.id, name: "sample", slug: "q3-revenue-review", title: "Q3 revenue review", kind: "single", version: "v4", number: 4, uses: [], person: "alex", size: copied.length, keptAt: 0 }),
  open() {
    const folder = new Directory(Paths.cache, "sample-copy"), policy = "sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts";
    folder.create({ intermediates: true, idempotent: true });
    new File(folder, "0").writeSync(copied);
    new File(folder, "copy.json").writeSync(JSON.stringify({ form: 1, server: team.baseUrl, roots: ["/api/preview/sample/"], start: "index.html", files: [{ path: "index.html", size: copied.length,
      headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": policy, "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" } }] }));
    return openCopy(folder);
  },
} };

const none = { copies: { ...sampleData.copies, all: async () => [], count: () => 0, used: () => 0 } };
const answer = (reason: "offline" | "refused", more: Partial<Data> = none) => ({ data: { readArtifacts: async () => ({ ok: false as const, reason }), ...more } });

const told = <Notifications onLibrary={() => {}} onOpen={() => {}} />;
const mail = (of: string, place: number, more?: Partial<Notice>) => <Mail library={team} notice={{ ...notices(of)[place]!, version: 4, ...more }} onOpen={() => {}} />;

const comments = (change: Partial<CommentServer>): Partial<Data> => ({ commentServer: () => ({ ...sampleComments(), ...change }) });
const begun: Partial<Data> = { commentServer: begunComments };
const lost = "Draft, The numbers for May came in today. I have put them in the table, and the total is now the same as on the first page. Can you look at the two that are marked?";
const written = "Good, I’ll round it. The chart is yours.";
const filter: [string, string] = ["Filter", "Show resolved (2)"];

const pictures = (state: string, change: Partial<CommentServer>, then: string) => { const tap: [string, string] = ["Add pictures", then]; return { screen: <Reader state={state} thread="split" text="See the chart." tap={tap} />, tap, data: comments(change) }; };
const publishing = (initial?: ComponentProps<typeof NewArtifact>["initial"]) => <NewArtifact file={{ name: "Vendor agreement.pdf", size: 1.6 * 1024 ** 2 } as Share} initial={initial} onCancel={() => {}} onPublished={() => {}} />;
const file = publishing();

/** The states of the approved prototype that the app can show, by the prototype's names. */
export const states: Record<string, { screen: ReactElement; data?: Partial<Data>; tap?: [button: string, item: string] }> = {
  "templates": { screen: <TemplateSample /> },
  "template-detail": { screen: <TemplateSample initial="builtin-crm" /> },
  "template-save": { screen: <TemplateSample initial="save" /> },
  "template-workspace": { screen: <TemplateSample initial="save" />, tap: ["Workspace", "New artifact for Team"] },
  "template-edit": { screen: <TemplateSample initial="plan" />, tap: ["Edit template", "Save changes"] },
  "template-remove": { screen: <TemplateSample initial="plan" />, tap: ["Remove template", "Cancel"] },
  "first-address": { screen: <OpenLibrary /> },
  "first-typing": { screen: <OpenLibrary initialAddress={servers.team.host} /> },
  "first-unreachable": { screen: refused("unreachable", "down.example.test") },
  "first-insecure": { screen: refused("insecure", "http://team.example.test") },
  "first-allowed": { screen: refused("insecure", "http://team.example.test"), data: { allowsHttp: true } },
  "first-other": { screen: refused("other", "www.example.test") },
  "first-old": { screen: refused("old", "old.example.test") },
  "first-new": { screen: refused("new", "new.example.test") },
  "first-off": { screen: refused("off", "nologin.example.test") },
  "first-moved": { screen: refused("moved", "moved.example.test") },
  "first-invalid": { screen: refused("invalid", "team example") },
  // The browser lies over this one.
  "first-browser": { screen: <OpenLibrary initialAddress={servers.team.host} signingIn /> },
  "first-waiting": { screen: waiting("closed") },
  "first-declined": { screen: waiting("declined") },
  "first-no-answer": { screen: waiting("offline") },
  "first-done": { screen: <Current signedIn /> },
  "server-library": { screen: <Current />, data: custom },
  "server-drawer": { screen: <Current />, data: custom, tap: ["Open sidebar. Team, alex@example.test", "Settings"] },
  "server-settings": { screen: <Settings onAccount={() => {}} onAddServer={() => {}} onLicenses={() => {}} />, data: custom },
  "accounts-one": { screen: <Current />, tap: ["Open sidebar. Team, alex@example.test", "Settings"] },
  "accounts-two": { screen: <Current />, data: two, tap: ["Open sidebar. Team, alex@example.test", "Settings"] },
  "accounts-long": { screen: <Current />, data: long },
  "accounts-add": { screen: <SignIn adding={{ onCancel() {}, onSignedIn() {} }} /> },
  "accounts-insecure": { screen: <Current />, data: { accounts: only({ ...team, insecure: true }) } },
  "settings-main": { screen: <Settings onAccount={() => {}} onAddServer={() => {}} onLicenses={() => {}} />, data: two },
  "settings-update": { screen: <Settings onAccount={() => {}} onAddServer={() => {}} onLicenses={() => {}} />, data: { ...two, appUpdate: { made: new Date(2026, 11, 31, 7, 35), ready: true } } },
  "settings-layout": { screen: <Settings onAccount={() => {}} onAddServer={() => {}} onLicenses={() => {}} />, data: two, tap: [Platform.OS === "ios" ? "Large grid" : "Default layout", "Small grid"] },
  "settings-appearance": { screen: <Settings onAccount={() => {}} onAddServer={() => {}} onLicenses={() => {}} />, data: two, tap: [Platform.OS === "ios" ? "System" : "Appearance", "Dark"] },
  "settings-licenses": { screen: <LicenseList onPart={() => {}} /> },
  "settings-license": { screen: <License name="react-native" /> },
  "settings-account": { screen: <Account library={team} onSignedOut={() => {}} /> },
  "accounts-signout": { screen: <Account library={team} onSignedOut={() => {}} />, tap: ["Sign out", "Cancel"] },
  "accounts-expired": { screen: <Current />, data: expired },
  "accounts-expiredmenu": { screen: <Current />, data: expired, tap: ["Open sidebar. Team, alex@example.test. Your session has expired.", "Settings"] },
  // These are not in the prototype.
  "accounts-left": { screen: <Current />, data: { accounts: { ...only(studio), left: { name: "Team", baseUrl: team.baseUrl, confirmed: true } } } },
  "accounts-unconfirmed": { screen: <Leaving />, tap: ["Sign out", "Open in browser"], data: { accounts: { ...only(studio), left: { name: "Team", baseUrl: team.baseUrl, confirmed: false } } } },
  "accounts-unreadable": { screen: <Unreadable />, data: { accounts: { libraries: [], unreadable: "now" } } },
  "accounts-newer": { screen: <Unreadable />, data: { accounts: { libraries: [], unreadable: "newer" } } },
  "library-feed": { screen: <Current /> },
  "library-nofolders": { screen: <Current collections />, data: { readFolders: async () => ({ ok: true, more: false, pinned: [], items: [] }) } },
  "library-emptyfolder": { screen: <FolderPage library={team} folder={{ id: "none", name: "Harbour" }} onBack={() => {}} onOffline={() => {}} /> },
  "library-gonefolder": { screen: <FolderPage library={team} folder={{ id: "none", name: "Harbour" }} onBack={() => {}} onOffline={() => {}} />, data: { readArtifacts: async () => ({ ok: true, more: false, pinned: [], items: [], gone: true }) } },
  // The menu is opened by holding a card: "Pin" in it fails here.
  "library-pinfailed": { screen: <Current />, data: { setPinned: async () => false } },
  "library-grid": { screen: <Current />, data: { layout: "small" } },
  "library-empty": { screen: <Current />, data: { readArtifacts: async () => ({ ok: true, more: false, pinned: [], items: [] }) } },
  "library-loading": { screen: <Current />, data: { readArtifacts: () => never } },
  "library-noanswer": { screen: <Current />, ...answer("offline") },
  "library-problem": { screen: <Current />, ...answer("refused") },
  "library-folder": { screen: <FolderPage library={team} folder={{ id: "harbour", name: "Harbour" }} onBack={() => {}} onOffline={() => {}} /> },
  "library-folders": { screen: <Current collections /> },
  "library-search": { screen: <Current />, tap: [search, "Recently opened"] },
  "library-results": { screen: <Current searchFor="northwind" />, tap: [search, "Customer interview notes, Lena Fischer, 9 days ago"] },
  "library-none": { screen: <Current searchFor="inventory" />, tap: [search, "No results for “inventory”"] },
  // Short, so that the end is on the screen.
  "library-tail": { screen: <Current />, data: { readArtifacts: async (_, page) => page ? { ok: false, reason: "offline" } : { ok: true, more: true, pinned: [], items: library("team").items.slice(-1) } } },
  "reader-controls": { screen: artifact, data: preview(served), tap: ["Full screen", "Show controls, 2 unread"] },
  "reader-controls-over-dark": { screen: artifact, data: preview(`${served}dark/`), tap: ["Full screen", "Show controls, 2 unread"] },
  // "Like" is in the menu behind "More".
  "reader-like": { screen: artifact, data: preview(served), tap: ["More", "Keep offline"] },
  "reader-like-failed": { screen: artifact, data: { ...preview(served), ...comments({ likes: { read: async () => ({ count: 12, liked: false }), save: async () => { throw new Error("No route"); } } }) }, tap: ["More", "Keep offline"] },
  "reader-official": { screen: report("v3"), data: preview(served), tap: ["Q3 revenue review", "Official · v3. Versions"] },
  "reader-older": { screen: report("v2"), data: preview(served), tap: ["Q3 revenue review", "Older · v2. Versions"] },
  "reader-versions": { screen: report("v3"), data: preview(served), tap: ["Official · v3. Versions", "Version 4, You, 2 hours ago"] },
  "reader-versions-noanswer": { screen: report("v3"), data: { ...preview(served), readVersions: async () => ({ ok: false, reason: "unreachable" }) }, tap: ["More", "Versions"] },
  // Without an address there is no page to show either.
  "reader-stopped": { screen: <ArtifactView address="" page="" onLink={() => {}} onFail={() => {}} /> },
  // A tap on the page does nothing here. The picture waits for the button then.
  "reader-artifact": { screen: artifact, data: preview(served), tap: ["Q3 revenue review", "Full screen"] },
  "reader-missing": unopened("missing"),
  "reader-passcode": { screen: artifact, data: asksPasscode },
  "reader-empty": { screen: artifact, data: asksPasscode, tap: ["Open", "Enter the passcode."] },
  "reader-again": { screen: artifact, data: { ...asksPasscode, isUnlocked: () => true } },
  "reader-unreachable": unopened("unreachable"),
  "reader-problem": unopened("problem"),
  "reader-no-pages": { screen: report(undefined, "document"), data: preview(served, ["downloads"]) },
  "reader-no-live-data": { screen: artifact, data: preview(served, ["db", "preview-frame"]) },
  "reader-deadlink": { screen: artifact, data: preview(served), tap: ["Next page", "Go to the first page"] },
  "reader-dialog": { screen: <ArtifactView address={served} page="sample" onLink={() => {}} onFail={() => {}} />, tap: ["Remove row", "Message from this artifact"] },
  "offline-copy": { screen: artifact, data: kept },
  "offline-copycontrols": { screen: artifact, data: kept, tap: ["Full screen", "Show controls"] },
  "offline-library": { screen: <Current />, ...answer("offline", {}) },
  "offline-problem": { screen: <Current />, ...answer("refused", {}) },
  "offline-list": { screen: <Offline onOpen={() => {}} />, data: two },
  "offline-one": { screen: <Offline onOpen={() => {}} /> },
  "offline-none": { screen: <Offline onOpen={() => {}} />, data: none },
  "offline-full": { screen: artifact, data: { ...preview(served), copies: { ...sampleData.copies, keep: async () => ({ ok: false, reason: "room" }) } }, tap: ["Keep offline", "Show copies"] },
  "notifications-list": { screen: told },
  "notifications-two": { screen: told, data: two },
  "notifications-opened": { screen: <Reader state="notifications-opened" thread="split" goal="split-2" /> },
  "notifications-more": { screen: told, tap: ["More", "Mark all as read"] },
  "notifications-read": { screen: told, data: { readNotices: async ({ id }) => ({ ok: true, items: notices(id).map(notice => ({ ...notice, read: true })) }) } },
  "notifications-none": { screen: told, data: { readNotices: async () => ({ ok: true, items: [] }) } },
  // These are not in the prototype.
  "mail": { screen: mail("team", 0, { artifact: { slug: "q3-revenue-review", title: "Q3 revenue review", kind: "single", cover: "v4" } }) },
  "mail-long": { screen: mail("kinds", 3), data: two },
  "mail-link": { screen: mail("kinds", 2) },
  "notifications-kinds": { screen: told, data: { ...two, readNotices: async ({ id }) => ({ ok: true, items: id === "team" ? notices("kinds") : [] }) } },
  "notifications-trouble": { screen: told, data: { accounts: { libraries: [team, { ...studio, expired: true }, { ...studio, id: "print", name: "Print room", baseUrl: "https://print.example.test" }, { ...studio, id: "lab", name: "Lab", insecure: true }], current: team }, readNotices: async ({ id }) => id === "print" ? { ok: false, reason: "offline" } : { ok: true, items: notices(id) } } },
  "notifications-noanswer": { screen: told, data: { ...two, readNotices: async () => ({ ok: false, reason: "offline" }) } },
  "share-file": { screen: file },
  "share-two": { screen: file, data: two },
  "share-server": { screen: file, data: two, tap: ["Team", "Studio"] },
  "share-folder": { screen: file, tap: [Platform.OS === "ios" ? "No collection" : "Collection", "Finance"] },
  "share-access": { screen: file, tap: [Platform.OS === "ios" ? "Private" : "Who can open it", "Anyone with the link"] },
  "share-progress": { screen: publishing({ busy: true, part: .62 }) },
  "share-failed": { screen: publishing({ problem: "The connection was lost. Nothing was published." }) },
  // These are not in the prototype.
  "share-sending": { screen: publishing({ busy: true }) },
  "share-unsure": { screen: publishing({ problem: "It is not clear whether the upload arrived. Try again to check.", unsure: true }) },
  "share-closed": { screen: publishing({ problem: "Published, but the access wasn’t changed, and only you can open it. Tap “Try again” to repeat only this step.", slug: "agreement" }), data: two },
  "share-nofolder": { screen: publishing({ problem: "Published, but it isn’t in the collection yet, and only you can open it. Tap “Try again” to do only the rest.", slug: "agreement" }) },
  "share-expired": { screen: file, data: expired },
  "share-insecure": { screen: file, data: { accounts: only({ ...team, insecure: true }) } },
  "share-nofolders": { screen: file, data: { readFolders: async () => ({ ok: false, reason: "offline" }) } },
  "comments-list": { screen: <Reader state="comments-list" /> },
  "comments-full": { screen: <Reader state="comments-full" height="full" /> },
  "comments-filter": { screen: <Reader state="comments-filter" tap={filter} />, tap: filter },
  "comments-resolved": { screen: <Reader state="comments-resolved" height="full" resolved /> },
  "comments-none": { screen: <Reader state="comments-none" />, data: { commentServer: () => sampleComments("none") } },
  // These are not in the prototype.
  "comments-loading": { screen: <Reader state="comments-loading" />, data: comments({ list: () => never }) },
  "comments-refused": { screen: <Reader state="comments-refused" />, data: comments({ access: async scope => ({ ...await sampleComments().access(scope), canRead: false }) }) },
  "comments-offline": { screen: <Reader state="comments-offline" />, data: comments({ list: async () => { throw new Error("No route"); } }) },
  "comments-thread": { screen: <Reader state="comments-thread" thread="split" /> },
  "comments-react": { screen: <Reader state="comments-react" thread="split" tap={["Message actions", "🎉"]} />, tap: ["Message actions", "🎉"] },
  "comments-emoji": { screen: <AllEmoji state="comments-emoji" /> },
  "comments-react-failed": { screen: <Reader state="comments-react-failed" thread="split" tap={["👍: 2 reactions", "No answer from the server. Try again."]} />, tap: ["👍: 2 reactions", "No answer from the server. Try again."], data: comments({ react: async () => { throw new Error("No route"); } }) },
  "comments-undo": { screen: <Reader state="comments-undo" thread="split" tap={["Resolve", "Undo"]} />, tap: ["Resolve", "Undo"] },
  "comments-reply": { screen: <Reader state="comments-reply" thread="split" text={written} /> },
  "comments-reply-long": { screen: <Reader state="comments-reply-long" height="full" thread="split" text={`${written} `.repeat(9)} /> },
  "comments-mention": { screen: <Reader state="comments-mention" height="full" thread="split" text={`${written.slice(0, -1)}, @Jo`} /> },
  "comments-sending": { screen: <Reader state="comments-sending" thread="split" text={written} sends />, data: comments({ send: () => never }) },
  "comments-unsent": { screen: <Reader state="comments-unsent" thread="split" text={written} sends />, data: comments({ send: async () => { throw new Error("No route"); } }) },
  "comments-no-reply": { screen: <Reader state="comments-no-reply" thread="split" text={written} sends />, data: comments({ send: async () => { throw new ArtifactApiError(403, "Replies are not allowed"); } }) },
  "comments-new": { screen: <Reader state="comments-new" text="Ready to go from my side." /> },
  "comments-new-place": { screen: <Reader state="comments-new-place" text="Is this before or after refunds?" about="Net revenue closed at $4.82M, 9% above plan. Expansion in existing accounts carried the quarter" /> },
  "comments-newer": { screen: <Reader state="comments-newer" text="Ready to go from my side." />, data: comments({ access: async scope => ({ ...await sampleComments().access(scope), canCreate: false }) }) },
  "comments-newer-place": { screen: <Reader state="comments-newer-place" text="Is this before or after refunds?" about="Net revenue closed at $4.82M, 9% above plan. Expansion in existing accounts carried the quarter" />, data: comments({ access: async scope => ({ ...await sampleComments().access(scope), canCreate: false }) }) },
  "comments-new-unsent": { screen: <Reader state="comments-new-unsent" text="Ready to go from my side." sends />, data: comments({ create: async () => { throw new Error("No route"); } }) },
  "comments-drafts": { screen: <Reader state="comments-drafts" />, data: begun },
  "comments-drafts-thread": { screen: <Reader state="comments-drafts-thread" tap={["Draft, Good, I’ll round it. The chart is yours.", "Send"]} />, tap: ["Draft, Good, I’ll round it. The chart is yours.", "Send"], data: begun },
  "comments-drafts-resolved": { screen: <Reader state="comments-drafts-resolved" height="full" tap={["Draft, The currency is missing again in version 4.", "Reopen"]} />, tap: ["Draft, The currency is missing again in version 4.", "Reopen"], data: begun },
  "comments-drafts-gone": { screen: <Reader state="comments-drafts-gone" height="full" tap={[lost, "This discussion is no longer available with your current access. Your draft is preserved."]} />, tap: [lost, "This discussion is no longer available with your current access. Your draft is preserved."], data: begun },
  "comments-drafts-discard": { screen: <Reader state="comments-drafts-discard" tap={["Discard draft, The currency is missing again in version 4.", "Discard"]} />, tap: ["Discard draft, The currency is missing again in version 4.", "Discard"], data: begun },
  // The tap takes the place of the system's own list of photos.
  "comments-pictures": pictures("comments-pictures", {}, "Remove picture"),
  "comments-pictures-uploading": pictures("comments-pictures-uploading", { upload: () => never }, "Remove picture"),
  "comments-pictures-failed": pictures("comments-pictures-failed", { upload: async () => { throw new Error("No route"); } }, "Picture, Try again"),
  "comments-pictures-four": pictures("comments-pictures-four", { choose: async () => [samplePicture(), samplePicture(), samplePicture(), samplePicture()] }, "Add pictures. A comment can have 4 pictures."),
  "comments-pictures-unreadable": pictures("comments-pictures-unreadable", { choose: async () => [undefined] }, "This picture can’t be read, so it was not added."),
  "comments-pictures-gone": { screen: <Reader state="comments-pictures-gone" />, data: comments({ drafts: () => ({ read: () => [lostPicture], write() {} }) }) },
  "comments-closed": { screen: <Reader state="comments-closed" resolved thread="title" /> },
  "comments-thread-long": { screen: <Reader state="comments-thread-long" height="full" thread="long" />, data: { commentServer: () => sampleComments("long") } },
  "comments-picture": { screen: <Reader state="comments-picture" height="full" thread="picture" />, data: { commentServer: () => sampleComments("long") } },
  "comments-picture-full": { screen: <Reader state="comments-picture-full" height="full" thread="picture" tap={["Picture, chart.png", "Close"]} />, tap: ["Picture, chart.png", "Close"], data: { commentServer: () => sampleComments("long") } },
  "comments-long": { screen: <Reader state="comments-long" height="full" />, data: { commentServer: () => sampleComments("long") } },
  "header-and-icons": { screen: <HeaderAndIcons /> },
  "comment-links": { screen: <CommentLinks /> },
  "hostile-page": { screen: <Hostile /> },
};

/** Shows the state in the link, for example `dev.reslope.app:/state/first-typing`. */
export function State() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const state = Object.hasOwn(states, name) ? states[name] : undefined;
  const marker = useMarker(state ? name : "", state?.tap);
  // A development warning would lie over the picture. The router loads this file at every start, so hide them only here.
  useFocusEffect(useCallback(() => {
    LogBox.ignoreAllLogs(true);
    return () => LogBox.ignoreAllLogs(false);
  }, []));
  return (
    // A new key starts the next state from scratch.
    <View key={name} testID={marker} collapsable={false} className="flex-1 bg-background">
      <Stack.Screen options={{ animation: "none" }} />
      {state ? <Sample data={state.data}>{state.screen}</Sample> : <StateList unknown={name} />}
    </View>
  );
}

/** The settings and the choice of a library last as long as the state is open. It starts with the phone's light or dark, whatever the app itself is set to. */
function Sample({ data, children }: { data?: Partial<Data>; children: ReactNode }) {
  const [allowsHttp, setAllowsHttp] = useState(data?.allowsHttp ?? false);
  const [layout, setUsual] = useState(data?.layout ?? sampleData.layout), [layouts, setLayouts] = useState(sampleData.layouts);
  const setLayout: Data["setLayout"] = (next, view) => view === undefined ? setUsual(next) : setLayouts(before => ({ ...before, [view]: next }));
  const [appearance, setAppearance] = useState<Appearance>("system");
  useEffect(() => Uniwind.setTheme(appearance), [appearance]);
  const [offlineLimit, setOfflineLimit] = useState(sampleData.offlineLimit);
  const [controlsPlace, setControlsPlace] = useState(sampleData.controlsPlace);
  const [accounts, setAccounts] = useState(data?.accounts ?? sampleData.accounts);
  const [shortcuts] = useState(() => new Map<string, Folder[]>());
  const collectionPins = useCallback<Data["collectionPins"]>(({ id }, next) => {
    if (next) shortcuts.set(id, next);
    return shortcuts.get(id) ?? [];
  }, [shortcuts]);
  const openLibrary = (id: string) => setAccounts({ ...accounts, current: accounts.libraries.find(library => library.id === id) });
  const closeLeft = () => setAccounts({ ...accounts, left: undefined });
  return <DataProvider value={{ ...sampleData, ...data, accounts, openLibrary, closeLeft, collectionPins, allowsHttp, setAllowsHttp, layout, layouts, setLayout, appearance, setAppearance, controlsPlace, setControlsPlace, offlineLimit, setOfflineLimit }}>{children}</DataProvider>;
}

function StateList({ unknown }: { unknown: string }) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <ScrollView contentContainerClassName="px-5" contentContainerStyle={{ paddingTop: top + 24, paddingBottom: bottom + 24 }}>
      <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Sample states</Text>
      <Text className="mt-1 mb-3 text-base text-text-secondary">{`There is no state "${unknown}". These exist:`}</Text>
      {Object.keys(states).map(name => (
        <Link key={name} replace href={`/state/${name}`} className="min-h-12 py-3 text-base text-foreground">{name}</Link>
      ))}
    </ScrollView>
  );
}
