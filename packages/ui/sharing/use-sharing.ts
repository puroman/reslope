import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ShareMemberResult, SharePanelData } from "@reslope/contracts/share-panel";
import { useToast } from "../design";
import { answerInTime } from "../reader/site-data";
import { useUi } from "../runtime";
import type { LinkState, Sharing } from "./share-model";
import { refusedWith, sharingRequest, unanswered, withReason } from "./sharing-request";

type State = { shown: Sharing | null; status: "loading" | "ready" | "saving" | "failed"; confirmed: boolean };

/** Reads and changes who can open one artifact. What the server last confirmed stays during a refresh,
    but not after a failed read or a conflict: then nothing is shown until the server has answered again. */
export function useSharing(slug: string, enabled: boolean, reason: string, onChanged: () => void) {
  const { request: send, t } = useUi(), { add: notify } = useToast();
  const request = useMemo(() => withReason(send, reason), [reason, send]);
  const [state, setState] = useState<State>({ shown: null, status: "loading", confirmed: false });
  const writing = useRef(false), reading = useRef<AbortController>(null), pages = useRef(1);
  const site = `/api/v1/artifacts/${encodeURIComponent(slug)}`, panelPath = `${site}/sharing?panel=1`;

  const load = useCallback(async (more = 0) => {
    if (writing.current) return;
    reading.current?.abort();
    const { signal } = reading.current = new AbortController(), wanted = pages.current + more;
    setState(now => ({ ...now, status: "loading" }));
    try {
      const page = (cursor = "") => sharingRequest<SharePanelData>(request, panelPath + cursor, { signal });
      let panel = await page();
      for (let read = 1; read < wanted && panel.nextCursor; read++) {
        const next = await page(`&cursor=${encodeURIComponent(panel.nextCursor)}`), known = new Set(panel.bindings.map(({ id }) => id));
        panel = { ...next, bindings: [...panel.bindings, ...next.bindings.filter(({ id }) => !known.has(id))] };
      }
      if (panel.requiresManagementReason && !reason) panel = { ...panel, canManageSharing: false, canManageMembers: false };
      const link = panel.canManageSharing ? await sharingRequest<LinkState>(request, `${site}/main-sharing`, { signal }) : null;
      if (signal.aborted) return;
      pages.current = wanted;
      setState({ shown: { panel, link }, status: "ready", confirmed: true });
    } catch {
      if (!signal.aborted) setState(now => ({ ...now, status: "failed", confirmed: false }));
    }
  }, [panelPath, reason, request, site]);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => void load();
    void (async () => { await load(); })();
    window.addEventListener("focus", refresh);
    window.addEventListener("reslope:shares-changed", refresh);
    return () => {
      reading.current?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("reslope:shares-changed", refresh);
    };
  }, [enabled, load]);

  /** Runs one change at a time, then reads everything again. A refusal is thrown; a conflict also drops what is shown.
      Without an answer the change may have been saved, so everything is read again before any level shows. */
  async function write<T>(change: (request: typeof fetch, site: string) => Promise<T>, conflicts = [401, 403, 404, 409]): Promise<T> {
    writing.current = true;
    reading.current?.abort();
    setState(now => ({ ...now, status: "saving" }));
    const changed = () => {
      onChanged();
      window.dispatchEvent(new CustomEvent("reslope:shares-changed", { detail: { slug } }));
    };
    const limit = answerInTime();
    try {
      const result = await change((input, init) => request(input, { ...init, signal: limit }), site);
      writing.current = false;
      changed();
      return result;
    } catch (error) {
      writing.current = false;
      const lost = unanswered(error), stale = lost || refusedWith(error, ...conflicts);
      setState(now => ({ ...now, status: stale ? "failed" : "ready", confirmed: !stale }));
      if (lost) {
        notify({ title: t("No answer from the server. The change may have been saved, so check who has access now."), timeout: 12_000 });
        changed();
      }
      throw error;
    }
  }
  const { shown, status, confirmed } = state, sharing = confirmed ? shown : null;
  const search = useCallback(async (term: string, signal: AbortSignal) =>
    // A refreshed list of people also asks for the search results again.
    sharing ? (await sharingRequest<{ members: ShareMemberResult[] }>(request, `${panelPath}&q=${encodeURIComponent(term)}`, { signal })).members : [],
  [panelPath, request, sharing]);
  return { sharing, status, load, write, search, isWriting: () => writing.current,
    /** Also known while nothing is shown, so that the address is never copied without its passcode. */
    asksPasscode: shown?.link?.policy.audience === "passcode" };
}
export type SharingController = ReturnType<typeof useSharing>;
