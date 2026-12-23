import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CommentSettings } from "@reslope/contracts/discussions/contracts";
import type { SharingPolicy, SharingState } from "@reslope/contracts/sharing-policy";
import type { DocumentSharingState, SharingAction } from "./main-sharing-model";
import { refusedWith, sharingRequest } from "./sharing-request";

/** The main link's settings. They can be changed only while the shown state is known to be current. */
export function useDocumentSharing(slug: string, enabled: boolean, request: typeof fetch) {
  const [data, setData] = useState<DocumentSharingState | null>(null);
  const [current, setCurrent] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keepsDiscussion, setKeepsDiscussion] = useState(true);
  const writing = useRef(false), reading = useRef<AbortController>(null);
  const site = `/api/sites/${encodeURIComponent(slug)}`, endpoint = `${site}/main-sharing`;

  const load = useCallback(async () => {
    if (writing.current) return;
    reading.current?.abort();
    const { signal } = reading.current = new AbortController();
    setCurrent(false);
    try {
      const next = await sharingRequest<DocumentSharingState>(request, endpoint, { signal });
      if (signal.aborted) return;
      setData(next);
      setCurrent(true);
      setFailed(false);
    } catch {
      if (!signal.aborted) setFailed(true);
    }
  }, [endpoint, request]);
  useLayoutEffect(() => {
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
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    sharingRequest<CommentSettings & { readerAccess: boolean }>(request, `${site}/comment-settings`, { signal: controller.signal })
      .then(({ mainPolicy, readerAccess }) => setKeepsDiscussion(!readerAccess || mainPolicy === "members"), () => {});
    return () => controller.abort();
  }, [enabled, request, site]);

  async function save(action: SharingAction | "custom", policy?: SharingPolicy) {
    if (!enabled || !current || !data || writing.current) return null;
    writing.current = true;
    reading.current?.abort();
    setBusy(true);
    setFailed(false);
    try {
      const saved = await sharingRequest<SharingState & { passcode: string | null }>(request, endpoint, {
        method: "PUT", body: { action, expectedRevision: data.revision, policy },
      });
      setData({ ...data, ...saved, ...(action === "stop" && { links: 0, members: 0 }) });
      return saved;
    } catch (error) {
      if (refusedWith(error, 401, 403, 404)) setData(null);
      if (refusedWith(error, 401, 403, 404, 409)) setCurrent(false);
      setFailed(true);
      throw error;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  return { data, busy, failed, keepsDiscussion, load, save, unavailable: !enabled || !current, loading: enabled && !current && !failed };
}
export type DocumentSharingController = ReturnType<typeof useDocumentSharing>;
