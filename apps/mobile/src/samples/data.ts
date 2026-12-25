import type { Data, Library } from "@/data";

/** The servers of the approved prototype. */
export const servers = {
  team: { name: "Team", host: "team.example.test", person: "Alex Morgan", email: "alex@example.test", version: "0.5.0" },
  studio: { name: "Studio", host: "studio.example.test", person: "Alex Morgan", email: "alex@studio.test", version: "0.5.0" },
};

const names = Object.values(servers);
export const [team, studio] = Object.entries(servers).map(([id, { name, host, person, email }]): Library => ({ id, name, baseUrl: `https://${host}`, person, email, insecure: false, expired: false })) as [Library, Library];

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
  openInBrowser() {},
};

/** What its report holds. */
export const versions = [
  { name: "Version 4", about: "Added the change by region · 2h" },
  { name: "Version 3", about: "Numbers checked by finance · Monday", official: true },
  { name: "Version 2", about: "Shorter introduction · 12 December" },
  { name: "Version 1", about: "First version · 10 December" },
];

export const comments = [
  { who: "Sam Okafor", when: "25m", spot: "Central Europe", text: "@Alex does this include the Vienna office?", unread: true },
  { who: "Priya Nair", when: "2h", spot: "Net revenue closed at $4.82M", text: "Can we split expansion from new business here? The board will ask which one moved.", replies: "2 replies", unread: true },
  { who: "Jonas Weber", when: "1d", text: "Can this go to the board on Friday? If so, let’s settle the open numbers first." },
  { who: "Mei Tanaka", when: "1d", spot: "41 days", text: "The approval step alone is nine of these days.", replies: "1 reply" },
];
