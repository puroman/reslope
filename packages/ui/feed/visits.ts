import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { artifactStatusSchema, type ArtifactStatus } from "@reslope/contracts/artifact-status";
import { useLocalJson } from "../local-store";
import { useUi } from "../runtime";
import { forgetRecent, updateRecent } from "./recent-store";
import {
  EMPTY_RECENT, RECENT_KEY, addRecent, dropMissingRecent, metadata, parseRecent, probeRecent, recentHref, recentPreview,
  recentShelfItems, refreshRecent, type KnownSites, type RecentEntry, type RecentUnavailable, type RecentSummary,
} from "./core/history";

export type RecentTrackerProps = Omit<RecentEntry, "visitedAt">;
export default function RecentTracker(props: RecentTrackerProps) {
  const last = useRef("");
  const { title, slug, entry, kind, versionCount, versionId, shareToken, updatedAt, createdAt, authorName } = props;
  useEffect(() => {
    const item = { title, slug, entry, kind, versionCount, versionId, shareToken, updatedAt, createdAt, authorName, visitedAt: Date.now() };
    const path = recentHref(item);
    const record = path === last.current ? refreshRecent : addRecent;
    last.current = path;
    void updateRecent(rows => record(rows, item));
  }, [title, slug, entry, kind, versionCount, versionId, shareToken, updatedAt, createdAt, authorName]);
  return null;
}

export type RecentSite = { summary: RecentSummary; href: string; preview: string; visitedAt: number; unavailable?: RecentUnavailable };
export type RecentShelf = { items: RecentSite[]; ready: boolean; remove(slug: string): void; clear(): void };
type Check = RecentUnavailable | ArtifactStatus;
const subscribe = () => () => {};
const remove = (slug: string) => { void forgetRecent(slug); };
const clear = () => { void updateRecent(() => []); };

export function useRecentShelf(sites: KnownSites, { verify = false, signedIn = false } = {}): RecentShelf {
  const entries = useLocalJson(RECENT_KEY, parseRecent, EMPTY_RECENT);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const { request } = useUi();
  const seen = useRef(new Set<string>());
  const [checks, record] = useState(() => new Map<string, Check>());
  useEffect(() => {
    if (!verify) return;
    const prior = new Set(seen.current);
    const paths = new Map(entries.map(item => [recentPreview(item), metadata(item)]));
    for (const key of paths.keys()) seen.current.add(key);
    const batch = new Map<string, Check>();
    async function inspect(url: string) {
      const head = await request(url, { method: "HEAD", credentials: "same-origin", cache: "no-store" });
      if (head.ok) {
        const reply = await request(paths.get(url)!, { cache: "no-store" });
        const value = reply.ok && artifactStatusSchema.safeParse((await reply.json())?.status);
        if (value && value.success) batch.set(url, value.data);
      }
      return head.status;
    }
    void probeRecent(entries, sites, inspect, prior).then(errors => {
      if (signedIn && errors.size) void updateRecent(rows => dropMissingRecent(rows, errors));
      if (errors.size || batch.size) record(old => new Map([...old, ...batch, ...errors]));
    });
  }, [entries, sites, verify, signedIn, request]);
  const items = useMemo(() => {
    const errors = new Map<string, RecentUnavailable>();
    for (const [key, result] of checks) if (typeof result === "string") errors.set(key, result);
    return recentShelfItems(entries, sites, errors).map(item => {
      const status = item.summary.status ?? checks.get(item.preview);
      if (status && typeof status !== "string" && !item.unavailable) item.summary.status = status;
      return item;
    });
  }, [checks, sites, entries]);
  return { items, ready, clear, remove };
}
