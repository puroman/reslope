import { starters } from "../../../src/lib/template-library/starters";

export type ArtifactKind = "single" | "folder" | "document";
export type Visibility = "private" | "unlisted" | "public";
export type Audience = "private" | "team" | "signed_in" | "link" | "public" | "passcode";

export interface MockUser {
  id: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  tone: number;
}

export interface MockVersion {
  id: string;
  number: number;
  createdAt: number;
  authorId: string;
  authorName: string;
  official: boolean;
  byteSize: number;
  fileCount: number;
  entry: string;
  note?: string;
}

export interface MockReaction {
  emoji: string;
  count: number;
  reacted: boolean;
}

export interface MockCommentMessage {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  authorTone: number;
  body: string;
  createdAt: number;
  updatedAt: number;
  edited: boolean;
  agent?: boolean;
  reactions: MockReaction[];
}

export interface MockCommentThread {
  id: string;
  siteSlug: string;
  siteId: string;
  versionId: string;
  versionNumber: number;
  status: "open" | "resolved";
  createdAt: number;
  updatedAt: number;
  unread: boolean;
  anchor: {
    kind: "document" | "text" | "element";
    schemaVersion: 1;
    filePath: string;
    quote?: string;
    selector?: string;
    label?: string;
  };
  messages: MockCommentMessage[];
}

export interface MockArtifact {
  siteId: string;
  slug: string;
  title: string;
  description: string;
  kind: ArtifactKind;
  visibility: Visibility;
  audience: Audience;
  pinned: boolean;
  folderId: string | null;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  authorId: string;
  authorName: string;
  draft?: boolean;
  retired?: { reason: string; replacementSlug?: string };
  uses: string[];
  liveSetup?: boolean;
  canvasColor: string;
  canvasDarkColor: string;
  accentHex: string;
  accentSecondaryHex: string;
  likes: { count: number; liked: boolean };
  versions: MockVersion[];
  officialVersionId: string | null;
  files: string[];
  thumbnailVersion: string;
  iconVersion?: string;
  serverIds: string[];
  desktopMove?: {
    server: string;
    state: "same" | "not-sent" | "newer-there" | "both-changed" | "gone-there";
    notSent?: number;
    maySend?: boolean;
  };
}

export interface MockFolder {
  id: string;
  name: string;
  createdAt: number;
  tags?: string[];
  sharedAudience?: Audience;
  pinnedMobile?: boolean;
}

export interface MockNotification {
  id: string;
  slug: string;
  siteId: string;
  versionId: string;
  threadId: string;
  messageId: string;
  title: string;
  authorName: string;
  mentioned: boolean;
  agent: boolean;
  excerpt: string;
  createdAt: number;
  read: boolean;
  filePath: string;
}

export interface MockTemplate {
  id: string;
  title: string;
  description: string;
  kind: ArtifactKind;
  scope: "builtin" | "personal" | "workspace";
  versionId: string;
  canManage: boolean;
  aliases: string[];
  capabilities: string[];
  matches: string[];
  files: string[];
  fileCount: number;
  byteSize: number;
  entry: string;
  instructions: string;
  previewHtml?: string;
  previewSlug: string;
  updatedAt: number;
}

export interface MockServerAccount {
  id: string;
  name: string;
  address: string;
  baseUrl: string;
  account: string;
  person: string;
  here?: boolean;
  signedIn?: boolean;
  expired?: boolean;
  insecure?: boolean;
  shared?: boolean;
  unreadCount: number;
}

const NOW = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const USERS: Record<string, MockUser> = {
  maya: { id: "usr_maya", displayName: "Maya Chen", email: "maya@studio.test", avatarUrl: null, tone: 2 },
  leo: { id: "usr_leo", displayName: "Leo Novak", email: "leo@studio.test", avatarUrl: null, tone: 1 },
  priya: { id: "usr_priya", displayName: "Priya Nair", email: "priya@studio.test", avatarUrl: null, tone: 5 },
  sam: { id: "usr_sam", displayName: "Sam Patel", email: "sam@studio.test", avatarUrl: null, tone: 3 },
  agent: { id: "usr_agent", displayName: "Design Agent", email: "agent@studio.test", avatarUrl: null, tone: 4 },
};

export const SERVERS: MockServerAccount[] = [
  {
    id: "srv_studio",
    name: "Reslope Studio",
    address: "studio.reslope.test",
    baseUrl: "https://studio.reslope.test",
    account: "maya@studio.test",
    person: "Maya Chen",
    signedIn: true,
    shared: true,
    unreadCount: 2,
  },
  {
    id: "srv_studio_admin",
    name: "Reslope Studio",
    address: "studio.reslope.test",
    baseUrl: "https://studio.reslope.test",
    account: "maya.admin@studio.test",
    person: "Maya Chen (Admin)",
    signedIn: true,
    shared: true,
    unreadCount: 0,
  },
  {
    id: "srv_local",
    name: "This Mac",
    address: "local.reslope.localhost",
    baseUrl: "http://local.reslope.localhost",
    account: "Local library",
    person: "Maya Chen",
    here: true,
    unreadCount: 0,
  },
  {
    id: "srv_origin",
    name: "Origin Personal",
    address: "origin.reslope.test",
    baseUrl: "https://origin.reslope.test",
    account: "maya@personal.test",
    person: "Maya Chen",
    signedIn: true,
    unreadCount: 1,
  },
  {
    id: "srv_acme",
    name: "Acme Engineering",
    address: "artifacts.acme.test",
    baseUrl: "https://artifacts.acme.test",
    account: "sam@acme.test",
    person: "Sam Patel",
    signedIn: true,
    unreadCount: 0,
  },
];

export const INITIAL_FOLDERS: MockFolder[] = [
  { id: "fld_apps", name: "My Sloppy Apps", tags: ["type:app"], createdAt: NOW - 10 * DAY, pinnedMobile: true },
  { id: "fld_games", name: "Games", tags: ["type:game"], createdAt: NOW - 9 * DAY },
  { id: "fld_design", name: "Product Design", tags: ["project:reslope", "navigation"], createdAt: NOW - 40 * DAY, sharedAudience: "team", pinnedMobile: true },
  { id: "fld_eng", name: "Engineering", tags: ["project:reslope", "performance"], createdAt: NOW - 28 * DAY, sharedAudience: "team", pinnedMobile: true },
  { id: "fld_mkt", name: "Brand & Launch", tags: ["design-system"], createdAt: NOW - 14 * DAY },
];

export const INITIAL_ARTIFACTS: MockArtifact[] = [
  {
    siteId: "site_croissant",
    slug: "croissant-cup",
    title: "The Croissant Cup",
    description: "Four friends racing to five active days a week — workout timer, lift tracker, and Saturday bakery standings.",
    kind: "single",
    visibility: "unlisted",
    audience: "link",
    pinned: true,
    folderId: "fld_apps",
    tags: ["project:reslope", "type:app", "fitness", "club"],
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 8 * MIN,
    authorId: USERS.maya.id,
    authorName: USERS.maya.displayName,
    uses: ["db", "user", "comments"],
    canvasColor: "#101012",
    canvasDarkColor: "#101012",
    accentHex: "#facc15",
    accentSecondaryHex: "#b45309",
    likes: { count: 16, liked: true },
    officialVersionId: "ver_cr_v2",
    versions: [
      { id: "ver_cr_v2", number: 2, createdAt: NOW - 8 * MIN, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: true, byteSize: 908_000, fileCount: 1, entry: "index.html", note: "Added dark workout mode and live Cup standings" },
      { id: "ver_cr_v1", number: 1, createdAt: NOW - 3 * DAY, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 842_000, fileCount: 1, entry: "index.html", note: "Initial workout race for Hackney Breakfast Club" },
    ],
    files: ["index.html"],
    thumbnailVersion: "ver_cr_v2",
    iconVersion: "ic_cr2",
    serverIds: ["srv_studio", "srv_local", "srv_origin", "srv_studio_admin"],
    desktopMove: { server: "Reslope Studio", state: "same", maySend: true },
  },
  {
    siteId: "site_q4_nav",
    slug: "q4-design-review",
    title: "Q4 Navigation & Sidebar Review",
    description: "Unified rail geometry, pinned shortcuts, and responsive drawer gestures across Web, Desktop, and Mobile.",
    kind: "folder",
    visibility: "private",
    audience: "team",
    pinned: true,
    folderId: "fld_design",
    tags: ["project:reslope", "type:design-review", "navigation", "sidebar"],
    createdAt: NOW - 12 * DAY,
    updatedAt: NOW - 22 * MIN,
    authorId: USERS.maya.id,
    authorName: USERS.maya.displayName,
    uses: ["comments", "downloads"],
    canvasColor: "#fafafa",
    canvasDarkColor: "#111214",
    accentHex: "#74e1db",
    accentSecondaryHex: "#0f766e",
    likes: { count: 12, liked: true },
    officialVersionId: "ver_q4_v3",
    versions: [
      { id: "ver_q4_v3", number: 3, createdAt: NOW - 22 * MIN, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: true, byteSize: 428_400, fileCount: 6, entry: "index.html", note: "Aligned pinned icon corners to 8px" },
      { id: "ver_q4_v2", number: 2, createdAt: NOW - 2 * DAY, authorId: USERS.leo.id, authorName: USERS.leo.displayName, official: false, byteSize: 412_100, fileCount: 6, entry: "index.html", note: "Added Android Material 3 tones" },
      { id: "ver_q4_v1", number: 1, createdAt: NOW - 12 * DAY, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 380_000, fileCount: 5, entry: "index.html", note: "Initial cross-platform audit" },
    ],
    files: ["index.html", "tokens.html", "assets/rail.svg", "assets/drawer.svg", "styles.css", "reslope.json"],
    thumbnailVersion: "ver_q4_v3",
    iconVersion: "ic3",
    serverIds: ["srv_studio", "srv_local", "srv_studio_admin"],
    desktopMove: { server: "Reslope Studio", state: "not-sent", notSent: 1, maySend: true },
  },
  {
    siteId: "site_dark_tel",
    slug: "dark-canvas-telemetry",
    title: "Runtime Telemetry · Dark Canvas",
    description: "Sandboxed bridge latency, preview arrival timing, and adaptive dark-edge contrast verification.",
    kind: "single",
    visibility: "private",
    audience: "team",
    pinned: true,
    folderId: "fld_eng",
    tags: ["project:reslope", "type:report", "performance", "dark-mode"],
    createdAt: NOW - 9 * DAY,
    updatedAt: NOW - 2 * HOUR,
    authorId: USERS.leo.id,
    authorName: USERS.leo.displayName,
    uses: ["comments"],
    canvasColor: "#0e1116",
    canvasDarkColor: "#0e1116",
    accentHex: "#38bdf8",
    accentSecondaryHex: "#1d4ed8",
    likes: { count: 7, liked: false },
    officialVersionId: null,
    versions: [
      { id: "ver_tel_v2", number: 2, createdAt: NOW - 2 * HOUR, authorId: USERS.leo.id, authorName: USERS.leo.displayName, official: false, byteSize: 184_200, fileCount: 1, entry: "index.html" },
      { id: "ver_tel_v1", number: 1, createdAt: NOW - 9 * DAY, authorId: USERS.leo.id, authorName: USERS.leo.displayName, official: false, byteSize: 162_900, fileCount: 1, entry: "index.html" },
    ],
    files: ["index.html"],
    thumbnailVersion: "ver_tel_v2",
    iconVersion: "ic2",
    serverIds: ["srv_studio", "srv_local", "srv_origin"],
    desktopMove: { server: "Reslope Studio", state: "both-changed", notSent: 1, maySend: true },
  },
  {
    siteId: "site_launch",
    slug: "launch-checklist-live",
    title: "Release 0.5 Launch Readiness",
    description: "Live release readiness tracker with shared database state, connector refresh, and QA sign-offs.",
    kind: "single",
    visibility: "unlisted",
    audience: "link",
    pinned: true,
    folderId: null,
    tags: ["project:reslope", "type:plan", "release", "live-data"],
    createdAt: NOW - 6 * DAY,
    updatedAt: NOW - 4 * HOUR,
    authorId: USERS.priya.id,
    authorName: USERS.priya.displayName,
    uses: ["db", "user", "connectors", "comments"],
    liveSetup: true,
    canvasColor: "#faf8f4",
    canvasDarkColor: "#141416",
    accentHex: "#16a34a",
    accentSecondaryHex: "#15803d",
    likes: { count: 9, liked: true },
    officialVersionId: "ver_rel_v4",
    versions: [
      { id: "ver_rel_v4", number: 4, createdAt: NOW - 4 * HOUR, authorId: USERS.priya.id, authorName: USERS.priya.displayName, official: true, byteSize: 96_500, fileCount: 1, entry: "index.html" },
      { id: "ver_rel_v3", number: 3, createdAt: NOW - 2 * DAY, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 91_200, fileCount: 1, entry: "index.html" },
    ],
    files: ["index.html"],
    thumbnailVersion: "ver_rel_v4",
    iconVersion: "ic4",
    serverIds: ["srv_studio", "srv_local", "srv_origin"],
    desktopMove: { server: "Reslope Studio", state: "newer-there", maySend: true },
  },
  {
    siteId: "site_mobile_spec",
    slug: "mobile-gesture-spec",
    title: "Mobile Blur Drawer & Gestures",
    description: "Interactive spec for iOS liquid glass and Android Material 3 edge-swipe drawer physics, detents, and floating controls.",
    kind: "single",
    visibility: "public",
    audience: "public",
    pinned: true,
    folderId: "fld_design",
    tags: ["project:reslope", "type:prototype", "mobile", "ios", "android"],
    createdAt: NOW - 5 * DAY,
    updatedAt: NOW - 7 * HOUR,
    authorId: USERS.maya.id,
    authorName: USERS.maya.displayName,
    uses: ["comments"],
    canvasColor: "#0f292e",
    canvasDarkColor: "#0c2024",
    accentHex: "#74e1db",
    accentSecondaryHex: "#0d9488",
    likes: { count: 18, liked: false },
    officialVersionId: null,
    versions: [
      { id: "ver_mob_v2", number: 2, createdAt: NOW - 7 * HOUR, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 128_000, fileCount: 1, entry: "index.html" },
      { id: "ver_mob_v1", number: 1, createdAt: NOW - 5 * DAY, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 110_400, fileCount: 1, entry: "index.html" },
    ],
    files: ["index.html"],
    thumbnailVersion: "ver_tel_v2",
    iconVersion: "ic2",
    serverIds: ["srv_studio", "srv_origin"],
    desktopMove: { server: "Reslope Studio", state: "same", maySend: true },
  },
  {
    siteId: "site_arch_pdf",
    slug: "architecture-brief",
    title: "Self-Hosting Architecture Brief",
    description: "Single-droplet deployment guide, PostgreSQL migrations, S3/local storage layout, and sandbox threat model.",
    kind: "document",
    visibility: "private",
    audience: "private",
    pinned: false,
    folderId: null,
    tags: ["project:reslope", "type:reference", "architecture"],
    createdAt: NOW - 16 * DAY,
    updatedAt: NOW - 1 * DAY,
    authorId: USERS.sam.id,
    authorName: USERS.sam.displayName,
    uses: ["comments"],
    canvasColor: "#f3f4f6",
    canvasDarkColor: "#18181b",
    accentHex: "#6366f1",
    accentSecondaryHex: "#4338ca",
    likes: { count: 4, liked: false },
    officialVersionId: null,
    versions: [
      { id: "ver_arch_v1", number: 1, createdAt: NOW - 1 * DAY, authorId: USERS.sam.id, authorName: USERS.sam.displayName, official: false, byteSize: 1_840_000, fileCount: 1, entry: "index.html" },
    ],
    files: ["architecture-brief.pdf"],
    thumbnailVersion: "ver_arch_v1",
    serverIds: ["srv_studio", "srv_local"],
    desktopMove: { server: "Reslope Studio", state: "same", maySend: true },
  },
  {
    siteId: "site_cli_guide",
    slug: "cli-reference-guide",
    title: "Reslope CLI v0.5 Field Guide",
    description: "Commands, device sign-in, chunked uploads, templates, and JSON output contracts for scripting and agents.",
    kind: "single",
    visibility: "public",
    audience: "public",
    pinned: false,
    folderId: "fld_eng",
    tags: ["project:reslope", "type:guide", "cli", "agents"],
    createdAt: NOW - 18 * DAY,
    updatedAt: NOW - 2 * DAY,
    authorId: USERS.leo.id,
    authorName: USERS.leo.displayName,
    uses: ["comments"],
    canvasColor: "#f8fafc",
    canvasDarkColor: "#14161a",
    accentHex: "#0ea5e9",
    accentSecondaryHex: "#0369a1",
    likes: { count: 6, liked: false },
    officialVersionId: "ver_cli_v3",
    versions: [
      { id: "ver_cli_v3", number: 3, createdAt: NOW - 2 * DAY, authorId: USERS.leo.id, authorName: USERS.leo.displayName, official: true, byteSize: 74_800, fileCount: 1, entry: "index.html" },
      { id: "ver_cli_v2", number: 2, createdAt: NOW - 8 * DAY, authorId: USERS.leo.id, authorName: USERS.leo.displayName, official: false, byteSize: 68_100, fileCount: 1, entry: "index.html" },
    ],
    files: ["index.html"],
    thumbnailVersion: "ver_cli_v3",
    serverIds: ["srv_studio", "srv_origin"],
  },
  {
    siteId: "site_onboarding",
    slug: "onboarding-funnel-q4",
    title: "First Share in 30 Seconds · Funnel",
    description: "Drop-to-link conversion funnel and empty-state copy iterations for first-time workspaces.",
    kind: "single",
    visibility: "private",
    audience: "private",
    pinned: false,
    folderId: null,
    tags: ["project:reslope", "type:proposal", "onboarding"],
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 3 * DAY,
    authorId: USERS.maya.id,
    authorName: USERS.maya.displayName,
    draft: true,
    uses: ["comments"],
    canvasColor: "#ffffff",
    canvasDarkColor: "#161618",
    accentHex: "#f59e0b",
    accentSecondaryHex: "#b45309",
    likes: { count: 2, liked: false },
    officialVersionId: null,
    versions: [
      { id: "ver_onb_v2", number: 2, createdAt: NOW - 3 * DAY, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 52_300, fileCount: 1, entry: "index.html" },
    ],
    files: ["index.html"],
    thumbnailVersion: "ver_onb_v2",
    serverIds: ["srv_studio"],
  },
  {
    siteId: "site_brand",
    slug: "brand-identity-board",
    title: "Brand Identity & Accent Palette",
    description: "OKLCH neutral zinc scale, #74e1db brand teal, WCAG AA contrast matrix, and avatar tone ramps.",
    kind: "folder",
    visibility: "public",
    audience: "public",
    pinned: false,
    folderId: "fld_mkt",
    tags: ["project:reslope", "type:reference", "design-system"],
    createdAt: NOW - 21 * DAY,
    updatedAt: NOW - 5 * DAY,
    authorId: USERS.maya.id,
    authorName: USERS.maya.displayName,
    uses: ["comments"],
    canvasColor: "#eefaf8",
    canvasDarkColor: "#101c1c",
    accentHex: "#74e1db",
    accentSecondaryHex: "#0f766e",
    likes: { count: 11, liked: true },
    officialVersionId: null,
    versions: [
      { id: "ver_brd_v1", number: 1, createdAt: NOW - 5 * DAY, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 218_000, fileCount: 4, entry: "index.html" },
    ],
    files: ["index.html", "swatches.html", "logo.svg", "tokens.css"],
    thumbnailVersion: "ver_brd_v1",
    serverIds: ["srv_studio", "srv_origin"],
  },
  {
    siteId: "site_legacy",
    slug: "legacy-reader-audit",
    title: "Legacy Toolbar Audit (v0.2)",
    description: "Historical audit of the pre-floating reader bar. Superseded by Q4 Navigation & Sidebar Review.",
    kind: "single",
    visibility: "private",
    audience: "team",
    pinned: false,
    folderId: "fld_design",
    tags: ["project:reslope", "type:design-review", "navigation"],
    createdAt: NOW - 45 * DAY,
    updatedAt: NOW - 30 * DAY,
    authorId: USERS.sam.id,
    authorName: USERS.sam.displayName,
    retired: { reason: "Replaced by the unified floating reader group in 0.4", replacementSlug: "q4-design-review" },
    uses: ["comments"],
    canvasColor: "#f4f4f5",
    canvasDarkColor: "#18181b",
    accentHex: "#71717a",
    accentSecondaryHex: "#3f3f46",
    likes: { count: 1, liked: false },
    officialVersionId: null,
    versions: [
      { id: "ver_leg_v1", number: 1, createdAt: NOW - 30 * DAY, authorId: USERS.sam.id, authorName: USERS.sam.displayName, official: false, byteSize: 44_100, fileCount: 1, entry: "index.html" },
    ],
    files: ["index.html"],
    thumbnailVersion: "ver_leg_v1",
    serverIds: ["srv_studio"],
  },
];

/** More artifacts of the same kind as one above, so that the library has collections and single artifacts side by side. */
const more = (like: string, slug: string, title: string, folderId: string | null, age: number, look: Partial<MockArtifact> = {}): MockArtifact => {
  const base = INITIAL_ARTIFACTS.find(artifact => artifact.slug === like)!, id = `ver_${slug}`;
  return { ...base, siteId: `site_${slug}`, slug, title, folderId, pinned: false, officialVersionId: null, draft: false, updatedAt: NOW - age, createdAt: NOW - age, thumbnailVersion: id, desktopMove: undefined,
    versions: [{ ...base.versions[0], id, number: 1, createdAt: NOW - age, official: false, note: undefined }], ...look };
};
const arcadeGame = (slug: string, title: string, description: string, genre: string, days: number, color: string, accent: string) =>
  more("croissant-cup", slug, title, "fld_games", days * DAY, {
    description, tags: ["type:game", genre], uses: ["comments"], iconVersion: `ic_${slug}`,
    canvasColor: color, canvasDarkColor: color, accentHex: accent, accentSecondaryHex: color,
  });

export const ARCADE_GAMES = [
  arcadeGame("sunset-sprint", "Sunset Sprint", "Dodge traffic on the coast highway.", "racing", 1, "#211338", "#ff9562"),
  arcadeGame("lunar-drift", "Lunar Drift", "Land softly on the moon with a single tank of fuel.", "space", 3, "#0d1644", "#91d7ff"),
  arcadeGame("petal-pairs", "Petal Pairs", "Find six matching pairs in the garden.", "puzzle", 5, "#143d2c", "#ffb9cd"),
  arcadeGame("stack-city", "Stack City", "Time each drop to build a ten-story tower.", "arcade", 6, "#102b5c", "#ffbd41"),
  arcadeGame("echo-loop", "Echo Loop", "Watch the lights and play back the pattern.", "memory", 8, "#121513", "#cfff34"),
];

INITIAL_ARTIFACTS.push(
  more("croissant-cup", "neon-reaper", "Neon Reaper", "fld_games", 12 * MIN, {
    description: "Fight through the night market with a red mech. Destroy three ICE pylons and face KRONOS-IX.",
    canvasColor: "#061319", canvasDarkColor: "#061319", accentHex: "#ff783e", accentSecondaryHex: "#09545c",
    tags: ["type:game", "cyberpunk", "mobile"], uses: ["comments"], iconVersion: "ic_neon",
    versions: [{ id: "ver_neon-reaper", number: 1, createdAt: NOW - 12 * MIN, authorId: USERS.maya.id, authorName: USERS.maya.displayName, official: false, byteSize: 2_494_642, fileCount: 1, entry: "index.html" }],
  }),
  ...ARCADE_GAMES,
  more("croissant-cup", "espresso-dial", "Espresso Dial-In", "fld_apps", 14 * HOUR, { description: "Shot timer, grind clicks, and roast notes for morning espresso.", canvasColor: "#1c1410", canvasDarkColor: "#1c1410", accentHex: "#f59e0b", accentSecondaryHex: "#b45309", tags: ["type:app", "coffee"] }),
  more("croissant-cup", "split-tab", "Split the Tab", "fld_apps", 2 * DAY, { description: "Quick dinner receipt splitter with tip presets and Venmo links.", canvasColor: "#ecfdf5", canvasDarkColor: "#0f1c17", accentHex: "#10b981", accentSecondaryHex: "#047857", tags: ["type:app", "utility"] }),
  more("croissant-cup", "weekend-vinyl", "Weekend Vinyl", "fld_apps", 4 * DAY, { description: "Crate shelf and random Side-A record picker for Sunday mornings.", canvasColor: "#1e1b4b", canvasDarkColor: "#141232", accentHex: "#fb7185", accentSecondaryHex: "#be123c", tags: ["type:app", "music"] }),
  more("launch-checklist-live", "weekly-metrics", "Weekly Metrics", null, 26 * HOUR, { description: "Active people and published artifacts by week.", accentHex: "#a5b4fc", accentSecondaryHex: "#4338ca" }),
  more("q4-design-review", "interview-notes", "Customer Interviews", "fld_design", 30 * HOUR, { description: "What five teams said about sharing.", accentHex: "#fda4af", accentSecondaryHex: "#be123c" }),
  more("launch-checklist-live", "pricing-calculator", "Pricing Calculator", null, 4 * DAY, { description: "Compare seats and storage.", accentHex: "#fcd34d", accentSecondaryHex: "#b45309" }),
  more("brand-identity-board", "launch-poster", "Launch Poster", "fld_mkt", 6 * DAY, { description: "The poster for the release.", accentHex: "#c4b5fd", accentSecondaryHex: "#6d28d9" }),
);

export const INITIAL_THREADS: MockCommentThread[] = [
  {
    id: "thr_q4_1",
    siteSlug: "q4-design-review",
    siteId: "site_q4_nav",
    versionId: "ver_q4_v3",
    versionNumber: 3,
    status: "open",
    createdAt: NOW - 55 * MIN,
    updatedAt: NOW - 14 * MIN,
    unread: true,
    anchor: {
      kind: "text",
      schemaVersion: 1,
      filePath: "index.html",
      quote: "Pinned shortcuts show 20px icons beside titles in the sidebar rail",
      label: "Sidebar shortcut spec",
    },
    messages: [
      {
        id: "msg_q4_1a",
        threadId: "thr_q4_1",
        authorId: USERS.leo.id,
        authorName: USERS.leo.displayName,
        authorTone: USERS.leo.tone,
        body: "@Maya Chen Should the pinned icons also inherit the 8px radius token on Android Material 3, or stay circular in the drawer?",
        createdAt: NOW - 55 * MIN,
        updatedAt: NOW - 55 * MIN,
        edited: false,
        reactions: [{ emoji: "👀", count: 2, reacted: true }],
      },
      {
        id: "msg_q4_1b",
        threadId: "thr_q4_1",
        authorId: USERS.maya.id,
        authorName: USERS.maya.displayName,
        authorTone: USERS.maya.tone,
        body: "Keep 6px–8px rounded squares on both iOS and Android so artifact icons read distinctly from circular people avatars.",
        createdAt: NOW - 14 * MIN,
        updatedAt: NOW - 14 * MIN,
        edited: false,
        reactions: [{ emoji: "👍", count: 3, reacted: false }],
      },
    ],
  },
  {
    id: "thr_q4_2",
    siteSlug: "q4-design-review",
    siteId: "site_q4_nav",
    versionId: "ver_q4_v3",
    versionNumber: 3,
    status: "open",
    createdAt: NOW - 3 * HOUR,
    updatedAt: NOW - 2 * HOUR,
    unread: false,
    anchor: {
      kind: "document",
      schemaVersion: 1,
      filePath: "index.html",
    },
    messages: [
      {
        id: "msg_q4_2a",
        threadId: "thr_q4_2",
        authorId: USERS.priya.id,
        authorName: USERS.priya.displayName,
        authorTone: USERS.priya.tone,
        body: "The desktop strip tint transition feels super calm on dark artifacts now. Ready to mark v3 as Official.",
        createdAt: NOW - 3 * HOUR,
        updatedAt: NOW - 3 * HOUR,
        edited: false,
        reactions: [{ emoji: "🎉", count: 2, reacted: true }],
      },
    ],
  },
  {
    id: "thr_q4_3",
    siteSlug: "q4-design-review",
    siteId: "site_q4_nav",
    versionId: "ver_q4_v2",
    versionNumber: 2,
    status: "resolved",
    createdAt: NOW - 2 * DAY,
    updatedAt: NOW - 1 * DAY,
    unread: false,
    anchor: {
      kind: "text",
      schemaVersion: 1,
      filePath: "index.html",
      quote: "Border contrast on Android light surface",
    },
    messages: [
      {
        id: "msg_q4_3a",
        threadId: "thr_q4_3",
        authorId: USERS.agent.id,
        authorName: USERS.agent.displayName,
        authorTone: USERS.agent.tone,
        agent: true,
        body: "Verified all 38 text/surface and field/surface pairs in scripts/design/tokens.mjs pass WCAG AA (>= 4.5:1 text, >= 3:1 edges) in v3.",
        createdAt: NOW - 1 * DAY,
        updatedAt: NOW - 1 * DAY,
        edited: false,
        reactions: [{ emoji: "✅", count: 1, reacted: true }],
      },
    ],
  },
  {
    id: "thr_tel_1",
    siteSlug: "dark-canvas-telemetry",
    siteId: "site_dark_tel",
    versionId: "ver_tel_v2",
    versionNumber: 2,
    status: "open",
    createdAt: NOW - 95 * MIN,
    updatedAt: NOW - 95 * MIN,
    unread: true,
    anchor: {
      kind: "document",
      schemaVersion: 1,
      filePath: "index.html",
    },
    messages: [
      {
        id: "msg_tel_1a",
        threadId: "thr_tel_1",
        authorId: USERS.sam.id,
        authorName: USERS.sam.displayName,
        authorTone: USERS.sam.tone,
        body: "@Maya Chen Notice how the desktop strip automatically picks up #0e1116 and flips icons to light ink without losing the 1px divider.",
        createdAt: NOW - 95 * MIN,
        updatedAt: NOW - 95 * MIN,
        edited: false,
        reactions: [],
      },
    ],
  },
  {
    id: "thr_launch_1",
    siteSlug: "launch-checklist-live",
    siteId: "site_launch",
    versionId: "ver_rel_v4",
    versionNumber: 4,
    status: "open",
    createdAt: NOW - 4 * HOUR,
    updatedAt: NOW - 4 * HOUR,
    unread: false,
    anchor: {
      kind: "document",
      schemaVersion: 1,
      filePath: "index.html",
    },
    messages: [
      {
        id: "msg_launch_1a",
        threadId: "thr_launch_1",
        authorId: USERS.priya.id,
        authorName: USERS.priya.displayName,
        authorTone: USERS.priya.tone,
        body: "All desktop macOS notarization and iOS TestFlight checks are green. Leaving the live connector on 15m refresh.",
        createdAt: NOW - 4 * HOUR,
        updatedAt: NOW - 4 * HOUR,
        edited: false,
        reactions: [{ emoji: "🚀", count: 4, reacted: true }],
      },
    ],
  },
  {
    id: "thr_croissant_1",
    siteSlug: "croissant-cup",
    siteId: "site_croissant",
    versionId: "ver_cr_v2",
    versionNumber: 2,
    status: "open",
    createdAt: NOW - 18 * MIN,
    updatedAt: NOW - 9 * MIN,
    unread: false,
    anchor: {
      kind: "document",
      schemaVersion: 1,
      filePath: "index.html",
    },
    messages: [
      {
        id: "msg_cr_1a",
        threadId: "thr_croissant_1",
        authorId: USERS.leo.id,
        authorName: USERS.leo.displayName,
        authorTone: USERS.leo.tone,
        body: "Love the running croissant along the set track! Can we also show Saturday's winning bakery right on the Cup tab?",
        createdAt: NOW - 18 * MIN,
        updatedAt: NOW - 18 * MIN,
        edited: false,
        reactions: [{ emoji: "🥐", count: 3, reacted: true }],
      },
      {
        id: "msg_cr_1b",
        threadId: "thr_croissant_1",
        authorId: USERS.maya.id,
        authorName: USERS.maya.displayName,
        authorTone: USERS.maya.tone,
        body: "Already in v2 — whoever hits five days first can announce the bakery straight from the Cup tab.",
        createdAt: NOW - 9 * MIN,
        updatedAt: NOW - 9 * MIN,
        edited: false,
        reactions: [{ emoji: "🔥", count: 2, reacted: false }],
      },
    ],
  },
  {
    id: "thr_mob_1",
    siteSlug: "mobile-gesture-spec",
    siteId: "site_mobile_spec",
    versionId: "ver_mob_v2",
    versionNumber: 2,
    status: "open",
    createdAt: NOW - 6 * HOUR,
    updatedAt: NOW - 6 * HOUR,
    unread: false,
    anchor: {
      kind: "document",
      schemaVersion: 1,
      filePath: "index.html",
    },
    messages: [
      {
        id: "msg_mob_1a",
        threadId: "thr_mob_1",
        authorId: USERS.leo.id,
        authorName: USERS.leo.displayName,
        authorTone: USERS.leo.tone,
        body: "Spring parameters (mass 1, stiffness 340, damping 30) match the floating ReaderGroup morphing pill cleanly.",
        createdAt: NOW - 6 * HOUR,
        updatedAt: NOW - 6 * HOUR,
        edited: false,
        reactions: [{ emoji: "✨", count: 1, reacted: false }],
      },
    ],
  },
];

export const INITIAL_NOTIFICATIONS: MockNotification[] = [
  {
    id: "ntf_1",
    slug: "q4-design-review",
    siteId: "site_q4_nav",
    versionId: "ver_q4_v3",
    threadId: "thr_q4_1",
    messageId: "msg_q4_1a",
    title: "Q4 Navigation & Sidebar Review",
    authorName: "Leo Novak",
    mentioned: true,
    agent: false,
    excerpt: "@Maya Chen Should the pinned icons also inherit the 8px radius token on Android Material 3?",
    createdAt: NOW - 55 * MIN,
    read: false,
    filePath: "index.html",
  },
  {
    id: "ntf_2",
    slug: "dark-canvas-telemetry",
    siteId: "site_dark_tel",
    versionId: "ver_tel_v2",
    threadId: "thr_tel_1",
    messageId: "msg_tel_1a",
    title: "Runtime Telemetry · Dark Canvas",
    authorName: "Sam Patel",
    mentioned: true,
    agent: false,
    excerpt: "Notice how the desktop strip automatically picks up #0e1116 and flips icons to light ink.",
    createdAt: NOW - 95 * MIN,
    read: false,
    filePath: "index.html",
  },
  {
    id: "ntf_3",
    slug: "q4-design-review",
    siteId: "site_q4_nav",
    versionId: "ver_q4_v3",
    threadId: "thr_q4_2",
    messageId: "msg_q4_2a",
    title: "Q4 Navigation & Sidebar Review",
    authorName: "Priya Nair",
    mentioned: false,
    agent: false,
    excerpt: "The desktop strip tint transition feels super calm on dark artifacts now. Ready to mark v3 as Official.",
    createdAt: NOW - 3 * HOUR,
    read: true,
    filePath: "index.html",
  },
  {
    id: "ntf_4",
    slug: "q4-design-review",
    siteId: "site_q4_nav",
    versionId: "ver_q4_v2",
    threadId: "thr_q4_3",
    messageId: "msg_q4_3a",
    title: "Q4 Navigation & Sidebar Review",
    authorName: "Design Agent",
    mentioned: false,
    agent: true,
    excerpt: "Verified all 38 text/surface and field/surface pairs pass WCAG AA in v3.",
    createdAt: NOW - 1 * DAY,
    read: true,
    filePath: "index.html",
  },
];

function starterCapabilities(caps?: Record<string, unknown>): string[] {
  if (!caps) return [];
  const names: string[] = [];
  if (caps.db) names.push("db");
  if (caps.user) names.push("user");
  if (caps.comments) names.push("comments");
  if (Array.isArray(caps.connectors) && caps.connectors.length) names.push("connectors");
  else if (caps.connectors && typeof caps.connectors === "object" && Object.keys(caps.connectors).length) names.push("connectors");
  return names;
}

const BUILTIN_TEMPLATES: MockTemplate[] = starters.map((s, idx) => {
  const files = Object.keys(s.files);
  const byteSize = Object.values(s.files).reduce((sum, content) => sum + content.length, 0);
  return {
    id: `builtin-${s.id}`,
    title: s.title,
    description: s.description,
    kind: files.length === 1 ? "single" : "folder",
    scope: "builtin",
    versionId: `ver_builtin_${s.id}`,
    canManage: false,
    aliases: [...s.aliases],
    capabilities: starterCapabilities(s.capabilities as Record<string, unknown> | undefined),
    matches: [],
    files,
    fileCount: files.length,
    byteSize,
    entry: "index.html",
    instructions: s.instructions,
    previewHtml: s.previewHtml,
    previewSlug: "q4-design-review",
    updatedAt: NOW - (idx + 1) * DAY,
  };
});

export const INITIAL_TEMPLATES: MockTemplate[] = [
  ...BUILTIN_TEMPLATES,
  {
    id: "tpl_weekly_status",
    title: "Weekly Product Metrics Report",
    description: "KPI summary strip, cohort table, and live data connector hook for recurring team reviews.",
    kind: "single",
    scope: "workspace",
    versionId: "ver_tpl_2",
    canManage: true,
    aliases: ["metrics", "weekly"],
    capabilities: ["db", "connectors"],
    matches: [],
    files: ["index.html"],
    fileCount: 1,
    byteSize: 34_100,
    entry: "index.html",
    instructions: "Point the connector to your weekly warehouse query and mark the reviewed snapshot as Official.",
    previewSlug: "launch-checklist-live",
    updatedAt: NOW - 6 * DAY,
  },
  {
    id: "tpl_mobile_proto",
    title: "Interactive Mobile Spec",
    description: "Phone-sized interactive prototype frame with iOS and Android notes and anchored feedback targets.",
    kind: "folder",
    scope: "personal",
    versionId: "ver_tpl_3",
    canManage: true,
    aliases: ["mobile-spec", "prototype"],
    capabilities: ["comments"],
    matches: [],
    files: ["index.html", "styles.css"],
    fileCount: 2,
    byteSize: 46_900,
    entry: "index.html",
    instructions: "Swap the prototype screens and adjust gesture spring timings.",
    previewSlug: "mobile-gesture-spec",
    updatedAt: NOW - 9 * DAY,
  },
];

export const TAG_GROUPS = [
  { name: "project", label: "Project", position: 0 },
  { name: "type", label: "Type", position: 1 },
];

export const ALL_FEATURES = [
  "app-session",
  "app-sign-in-phone",
  "comments-overview",
  "template-library",
  "start-private",
  "artifact-icons",
  "shared-folders",
  "mixed-feed",
  "library-search",
] as const;
