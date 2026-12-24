import { useCallback, useEffect, useMemo, useState } from "react";
import { useUi } from "../runtime";
import { readLocal, useLocalJson, writeLocal } from "../local-store";

export const PINS_KEY = "reslope:pins";
const EMPTY_PINS: string[] = [];

export function parsePins(raw: string | null): string[] {
  if (!raw) return EMPTY_PINS;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_PINS;
    return [...new Set(parsed.filter((item): item is string => typeof item === "string" && item.length > 0))];
  } catch {
    return EMPTY_PINS;
  }
}

const syncedUsers = new Set<string>();

export function usePins(userId: string | null, initialSlugsProp?: readonly string[]) {
  const { request } = useUi();
  const initialKey = initialSlugsProp === undefined ? null : initialSlugsProp.join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initialSlugs = useMemo(() => initialSlugsProp, [initialKey]);
  const local = useLocalJson(PINS_KEY, parsePins, EMPTY_PINS);
  const [account, setAccount] = useState<{ userId: string; slugs: string[] } | null>(() =>
    userId && initialSlugs ? { userId, slugs: [...initialSlugs] } : null,
  );
  const [pending, setPending] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    (async () => {
      const stored = readLocal(PINS_KEY);
      const localSlugs = parsePins(stored);
      if (localSlugs.length > 0 && !syncedUsers.has(userId)) {
        syncedUsers.add(userId);
        try {
          const res = await request("/api/v1/me/pins", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ slugs: localSlugs }),
          });
          if (res.ok) {
            const data = (await res.json()) as { slugs?: string[] };
            if (readLocal(PINS_KEY) === stored) writeLocal(PINS_KEY, null);
            if (alive && Array.isArray(data.slugs)) {
              setAccount({ userId, slugs: data.slugs });
              return;
            }
          } else {
            syncedUsers.delete(userId);
          }
        } catch {
          syncedUsers.delete(userId);
        }
      }
      if (initialSlugs !== undefined) {
        if (alive) setAccount({ userId, slugs: [...initialSlugs] });
        return;
      }
      try {
        const res = await request("/api/v1/me/pins");
        if (res.ok && alive) {
          const data = (await res.json()) as { slugs?: string[] };
          if (Array.isArray(data.slugs)) setAccount({ userId, slugs: data.slugs });
        }
      } catch {
        // Keep current state on network failure.
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId, initialSlugs, request]);

  const slugs = useMemo(() => {
    if (!userId) return local;
    if (account && account.userId === userId) return account.slugs;
    return initialSlugs ? [...initialSlugs] : EMPTY_PINS;
  }, [userId, account, initialSlugs, local]);

  const pinnedSet = useMemo(() => new Set(slugs), [slugs]);

  const toggle = useCallback(
    async (slug: string): Promise<boolean> => {
      const currentlyPinned = pinnedSet.has(slug);
      const nextPinned = !currentlyPinned;
      if (!userId) {
        const current = parsePins(readLocal(PINS_KEY));
        const next = nextPinned ? [slug, ...current.filter((s) => s !== slug)] : current.filter((s) => s !== slug);
        writeLocal(PINS_KEY, JSON.stringify(next));
        return nextPinned;
      }

      setPending((prev) => new Set(prev).add(slug));
      setAccount((prev) => {
        const base = prev && prev.userId === userId ? prev.slugs : slugs;
        const next = nextPinned ? [slug, ...base.filter((s) => s !== slug)] : base.filter((s) => s !== slug);
        return { userId, slugs: next };
      });
      try {
        const res = await request(`/api/v1/me/pins/${encodeURIComponent(slug)}`, {
          method: nextPinned ? "PUT" : "DELETE",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return nextPinned;
      } catch {
        setAccount((prev) => {
          const base = prev && prev.userId === userId ? prev.slugs : slugs;
          const reverted = currentlyPinned ? [slug, ...base.filter((s) => s !== slug)] : base.filter((s) => s !== slug);
          return { userId, slugs: reverted };
        });
        return currentlyPinned;
      } finally {
        setPending((prev) => {
          const next = new Set(prev);
          next.delete(slug);
          return next;
        });
      }
    },
    [pinnedSet, slugs, userId, request],
  );

  return { slugs, pinnedSet, pending, isPinned: (slug: string) => pinnedSet.has(slug), toggle };
}
