import type { LibraryEntry, LibraryPage } from "./catalog/pages";
import type { TemplateSummary } from "./templates";

export * from "./catalog/pages";

export type FeedEntry = LibraryEntry | { kind: "template"; template: TemplateSummary; workspaceId: string };
export type FeedPage = LibraryPage & { entries?: FeedEntry[] };
