import { createFilterPins } from "@/filters";
import type { Copy } from "@/copies";
import type { Artifact, Data, Library, Notice, Version, Where } from "@/data";
import { sampleComments } from "@/samples/comments";

/** The servers of the approved prototype. */
export const servers = {
  team: { name: "Team", host: "team.example.test", person: "Alex Morgan", email: "alex@example.test", version: "0.5.0" },
  studio: { name: "Studio", host: "studio.example.test", person: "Alex Morgan", email: "alex@studio.test", version: "0.5.0" },
};

const names = Object.values(servers);
export const [team, studio] = Object.entries(servers).map(([id, { name, host, person, email }]): Library => ({ id, name, baseUrl: `https://${host}`, person, email, insecure: false, expired: false })) as [Library, Library];

const [hour, day] = [3_600_000, 86_400_000];
type Sample = [title: string, kind: Artifact["kind"], author: string, age: number, mark?: { official?: true; pinned?: true }];
const samples: Record<string, Sample[]> = {
  team: [
    ["Q3 revenue review", "single", "You", 2 * hour, { official: true, pinned: true }],
    ["Onboarding flow prototype", "folder", "Priya Nair", 4 * hour],
    ["Pricing page, option B", "single", "You", day],
    ["Vendor agreement, signed copy.pdf", "document", "Mei Tanaka", day],
    ["Support load by hour", "single", "Jonas Weber", 2 * day],
    ["Northwind brand guide", "folder", "Lena Fischer", 2 * day, { official: true, pinned: true }],
    ["API latency dashboard", "single", "You", 3 * day],
    ["Release checklist", "document", "You", 4 * day, { pinned: true }],
    ["Harbour rollout kickoff", "folder", "Priya Nair", 6 * day],
    ["Depot routes, week 41", "single", "Sam Okafor", 8 * day],
    ["Customer interview notes", "document", "Lena Fischer", 9 * day],
  ],
  studio: [
    ["Spring window display", "folder", "You", 40 * 60_000, { pinned: true }],
    ["Poster grid, round 3", "single", "Ines Moreau", 3 * hour],
    ["Wayfinding signs, level 2", "single", "You", day, { official: true }],
    ["Exhibition floor plan", "document", "Tom Reyes", day],
  ],
};

/** The library of a server of the prototype. */
export function library(id: string) {
  const all = (samples[id] ?? []).map(([title, kind, author, age, mark]) => {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return { slug, title, kind, author, own: author === "You", updatedAt: Date.now() - age, official: mark?.official ?? false, page: `/s/${slug}`, pinned: mark?.pinned ?? false };
  });
  return { pinned: all.filter(({ pinned }) => pinned), items: all.filter(({ pinned }) => !pinned) };
}

const folders: Record<string, number[]> = { Finance: [0], Harbour: [1, 8, 9], Northwind: [2, 5, 10], Platform: [4, 6, 7], Legal: [3] };

function folder(name: string) {
  const all = newest("team");
  return (Object.entries(folders).find(([each]) => each.toLowerCase() === name)?.[1] ?? []).map(place => all[place]!);
}

/** What a word finds in the prototype, where artifacts have tags too. */
const tagged: Record<string, string[]> = { northwind: ["Q3 revenue review", "Pricing page, option B", "Northwind brand guide", "Customer interview notes"] };
const newest = (id: string) => {
  const { pinned, items } = library(id);
  return [...pinned, ...items].sort((a, b) => b.updatedAt - a.updatedAt);
};

function part(id: string, { folder: name, q = "", part, tags = [] }: Where) {
  if (part || tags.length) return (name ? folder(name) : newest(id)).filter(({ title, own }) => (!part || part !== "public" && own === (part === "owned")) && tags.every(tag => tagged[tag]?.includes(title)));
  if (name) return folder(name);
  const word = q.toLowerCase();
  return newest(id).filter(({ title, author }) => tagged[word]?.includes(title) ?? `${title} ${author}`.toLowerCase().includes(word));
}

type Told = [author: string, mentioned: boolean, title: string, excerpt: string, age: number, more?: Partial<Notice>];
const told: Record<string, Told[]> = {
  team: [
    ["Sam Okafor", true, "Q3 revenue review", "Does this include the Vienna office?", 25 * 60_000],
    ["Priya Nair", false, "Q3 revenue review", "Thanks. Rounded to one decimal is enough.", 40 * 60_000],
    ["Jonas Weber", true, "Support load by hour", "Can the rota start with this from January?", 3 * hour],
    ["Jonas Weber", false, "Q3 revenue review", "I can show that as its own bar.", day, { read: true }],
    ["Lena Fischer", false, "Northwind brand guide", "Yes, in white, and never below 24 pixels.", 2 * day, { read: true }],
  ],
  studio: [["Tom Reyes", true, "Wayfinding signs, level 2", "Are these heights final? The printer asks today.", hour]],
  /** Not in the prototype. */
  kinds: [
    ["Sam Okafor", false, "Q3 revenue review", "The table on page 2 has the new numbers.", 5 * 60_000, { agent: true }],
    ["Priya Nair", true, "Pricing page, option B", "", 20 * 60_000],
    ["Mei Tanaka", false, "Vendor agreement, signed copy.pdf", "The second page needs a date.", hour, { shared: { name: "Northwind legal" } }],
    ["Alexandra Konstantinopoulou-Weatherington", true, "A quarterly report with a title that is much longer than one line of a phone can hold", "This comment goes on for longer than the list shows. ".repeat(4), 2 * hour, { read: true, agent: true }],
  ],
};
export const notices = (id: string) => (told[id] ?? []).map(([author, mentioned, title, excerpt, age, more], place): Notice => ({ id: `n${place}`, createdAt: Date.now() - age, read: false, mentioned, author, agent: false, excerpt, title, ...more }));

/** Those of its report. */
const versions = (): Version[] => [
  { id: "v4", number: 4, current: true, official: false, createdAt: Date.now() - 2 * hour, own: true },
  { id: "v3", number: 3, current: false, official: true, createdAt: Date.now() - 3 * day, own: false, author: "Mei Tanaka" },
  { id: "v2", number: 2, current: false, official: false, createdAt: Date.now() - 13 * day, own: true },
  { id: "v1", number: 1, current: false, official: false, createdAt: Date.now() - 15 * day, own: true },
];

const megabyte = 1024 ** 2;
/** What the phone keeps. In the prototype documents too. */
const copies: Record<string, [title: string, number: number, size: number][]> = {
  team: [["Q3 revenue review", 4, 2.4], ["Onboarding flow prototype", 2, 41], ["Pricing page, option B", 2, 18], ["Northwind brand guide", 7, 348], ["Depot routes, week 41", 1, 88]],
  studio: [["Spring window display", 2, 96], ["Wayfinding signs, level 2", 5, 22]],
};
export const kept = (id: string) => (copies[id] ?? []).map(([title, number, size]): Copy => {
  const { slug, kind } = newest(id).find(each => each.title === title)!;
  return { account: id, name: slug, slug, title, kind, number, version: `v${number}`, uses: [], person: "alex", size: size * megabyte, keptAt: 0 };
});

/** Answers from memory. A state that needs another answer replaces that one method. */
export const sampleData: Omit<Data, "allowsHttp" | "setAllowsHttp" | "openLibrary"> = {
  async checkServer(address) {
    const server = names.find(({ host }) => host === address);
    return server ? { found: { baseUrl: `https://${address}`, allowInsecureHttp: false, name: server.name } } : { problem: "unreachable", address };
  },
  signIn: () => ({ open: async () => ({ ok: false, reason: "closed" }), cancel() {} }),
  accounts: { libraries: [team], current: team },
  signOut: async () => true,
  closeLeft() {},
  readAccounts() {},
  serverRelease: async id => servers[id as keyof typeof servers]?.version,
  readArtifacts: async ({ id }, _page, _signal, where) => ({ ok: true, more: false, tags: Object.keys(tagged), ...(where?.folder || where?.q || where?.part || where?.tags?.length ? { pinned: [], items: part(id, where) } : library(id)) }),
  search: async ({ id }, word) => {
    const folder = Object.keys(folders).find(name => name.toLowerCase().includes(word.toLowerCase()));
    return { ok: true, more: false, pinned: [], items: [...folder ? [{ kind: "collection" as const, folder: { id: folder.toLowerCase(), name: folder, count: folders[folder]!.length } }] : [], ...part(id, { q: word }).map(artifact => ({ kind: "artifact" as const, artifact }))] };
  },
  changeFolder: async () => undefined,
  readFolders: async () => ({ ok: true, more: false, pinned: [], items: Object.entries(folders).map(([name, { length }]) => ({ id: name.toLowerCase(), name, count: length })) }),
  readPiles: async () => new Map(),
  readNotices: async ({ id }) => ({ ok: true, items: notices(id) }),
  readNoticeTarget: async () => ({ ok: false, reason: "unreachable" }),
  readNotice: async () => true,
  hasUnread: async () => true,
  layout: "large",
  layouts: {},
  setLayout() {},
  appearance: "system",
  setAppearance() {},
  controlsPlace: { side: "right", height: 0 },
  setControlsPlace() {},
  appUpdate: { ready: false },
  restart() {},
  offlineLimit: 1024 ** 3,
  setOfflineLimit() {},
  setPinned: async () => true,
  share() {},
  keptCover: () => undefined,
  loadCover: async () => undefined,
  keptIcon: () => undefined,
  loadIcon: async () => undefined,
  keepIcons() {},
  recents: ({ id }) => ({ opened: newest(id).slice(0, 3), words: ["northwind", "dashboard", "Priya Nair"] }),
  rememberOpened() {},
  rememberWord() {},
  publish: () => new Promise(() => {}),
  arrange: async () => undefined,
  openArtifact() {},
  collectionPins: (_library, next) => next ?? [],
  filterPins: createFilterPins(() => ({ read: () => null, write() {}, remove() {} })),
  openLinked() {},
  previewAddress: async () => ({ ok: false, reason: "unreachable" }),
  findFile: async () => true,
  isGone: async () => false,
  copies: { pins: async () => [], prepare: async () => {}, subscribe: () => () => {}, turn: () => 0, find: async () => undefined, all: async ({ id }) => kept(id), count: account => kept(account).length, used: () => ["team", "studio"].flatMap(kept).reduce((sum, { size }) => sum + size, 0), outdated: ({ slug }) => slug === "pricing-page-option-b", open: () => undefined, keep: async () => ({ ok: true }), making: () => undefined, stop() {}, remove() {} },
  sendFor: () => async () => { throw new Error("There is no server"); },
  readVersions: async () => ({ ok: true, versions: versions() }),
  readDetails: async () => ({ audience: "tenant" }),
  enterPasscode: async () => "wrong",
  isUnlocked: () => false,
  commentServer: () => sampleComments(),
  openInBrowser() {},
  openLink: async () => {},
  beginSave: () => ({ add() {}, keep: async () => false, drop() {} }),
  loadFile: async () => ({ ok: false, reason: "unreachable" }),
};
