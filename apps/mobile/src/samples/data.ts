import type { Artifact, Data, Library, Version, Where } from "@/data";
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

function part(id: string, { folder: name, q = "" }: Where) {
  if (name) return folder(name);
  const word = q.toLowerCase();
  return newest(id).filter(({ title, author }) => tagged[word]?.includes(title) ?? `${title} ${author}`.toLowerCase().includes(word));
}

/** Those of its report. */
const versions = (): Version[] => [
  { id: "v4", number: 4, current: true, official: false, createdAt: Date.now() - 2 * hour, own: true },
  { id: "v3", number: 3, current: false, official: true, createdAt: Date.now() - 3 * day, own: false, author: "Mei Tanaka" },
  { id: "v2", number: 2, current: false, official: false, createdAt: Date.now() - 13 * day, own: true },
  { id: "v1", number: 1, current: false, official: false, createdAt: Date.now() - 15 * day, own: true },
];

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
  readArtifacts: async ({ id }, _page, _signal, where) => ({ ok: true, more: false, ...(where?.folder || where?.q ? { pinned: [], items: part(id, where) } : library(id)) }),
  readFolders: async () => ({ ok: true, more: false, pinned: [], items: Object.entries(folders).map(([name, { length }]) => ({ id: name.toLowerCase(), name, count: length })) }),
  twoColumns: false,
  setTwoColumns() {},
  appearance: "system",
  setAppearance() {},
  controlsPlace: { side: "right", height: 0 },
  setControlsPlace() {},
  setPinned: async () => true,
  share() {},
  keptCover: () => undefined,
  loadCover: async () => undefined,
  recents: ({ id }) => ({ opened: newest(id).slice(0, 3), words: ["northwind", "dashboard", "Priya Nair"] }),
  rememberOpened() {},
  rememberWord() {},
  openArtifact() {},
  previewAddress: async () => ({ ok: false, reason: "unreachable" }),
  sendFor: () => async () => { throw new Error("There is no server"); },
  readVersions: async () => ({ ok: true, versions: versions() }),
  readAudience: async () => "tenant",
  commentServer: () => sampleComments(),
  openInBrowser() {},
  openLink() {},
};

/** What its report holds. */
export const comments = [
  { who: "Sam Okafor", when: "25m", spot: "Central Europe", text: "@Alex does this include the Vienna office?", unread: true },
  { who: "Priya Nair", when: "2h", spot: "Net revenue closed at $4.82M", text: "Can we split expansion from new business here? The board will ask which one moved.", replies: "2 replies", unread: true },
  { who: "Jonas Weber", when: "1d", text: "Can this go to the board on Friday? If so, let’s settle the open numbers first." },
  { who: "Mei Tanaka", when: "1d", spot: "41 days", text: "The approval step alone is nine of these days.", replies: "1 reply" },
];
