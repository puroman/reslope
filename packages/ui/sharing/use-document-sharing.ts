import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { MainCommentPolicy } from "@reslope/contracts/discussions/contracts";
import type { SharingPolicy, SharingState, ViewerAccessChoice, ViewerAccessState } from "@reslope/contracts/sharing-policy";
import type { DocumentSharingState, MainDiscussion, SharingAction } from "./main-sharing-model";
import { refusedWith, sharingRequest } from "./sharing-request";

/** The main link's settings. They can be changed only while the shown state is known to be current. */
export function useDocumentSharing(slug: string, enabled: boolean, request: typeof fetch) {
  const [data, setData] = useState<DocumentSharingState | null>(null);
  const [current, setCurrent] = useState(false);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [discussion, setDiscussion] = useState<MainDiscussion | null>(null);
  const writing = useRef(false), reading = useRef<AbortController>(null);
  const site = `/api/v1/artifacts/${encodeURIComponent(slug)}`, endpoint = `${site}/main-sharing`, discussionEndpoint = `${site}/comment-settings`;

  const load = useCallback(async () => {
    if (writing.current) return;
    reading.current?.abort();
    const { signal } = reading.current = new AbortController();
    setCurrent(false);
    setFailed(false);
    try {
      const [next, settings] = await Promise.all([
        sharingRequest<DocumentSharingState>(request, endpoint, { signal }),
        sharingRequest<MainDiscussion>(request, discussionEndpoint, { signal }).catch(() => null),
      ]);
      if (signal.aborted) return;
      setData(next);
      setDiscussion(settings);
      setCurrent(true);
      setFailed(false);
    } catch {
      if (!signal.aborted) setFailed(true);
    }
  }, [endpoint, discussionEndpoint, request]);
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

  /** Runs one change at a time and reports what the server refused. */
  async function write<T>(send: (data: DocumentSharingState) => Promise<T>): Promise<T | null> {
    if (!enabled || !current || !data || writing.current) return null;
    writing.current = true;
    reading.current?.abort();
    setStatus("saving");
    setFailed(false);
    try {
      const result = await send(data);
      setStatus("saved");
      return result;
    } catch (error) {
      setStatus("idle");
      if (refusedWith(error, 401, 403, 404)) setData(null);
      if (refusedWith(error, 401, 403, 404, 409)) setCurrent(false);
      setFailed(true);
      throw error;
    } finally {
      writing.current = false;
    }
  }
  const save = (action: SharingAction | "custom", policy?: SharingPolicy) => write(async shown => {
    const saved = await sharingRequest<SharingState & { passcode: string | null }>(request, endpoint, {
      method: "PUT", body: { action, expectedRevision: shown.revision, policy },
    });
    setData({ ...shown, ...saved, ...(action === "stop" && { links: 0, members: 0 }) });
    return saved;
  });
  const saveViewerAccess = (choice: ViewerAccessChoice) => write(async shown => {
    const { viewerAccess } = await sharingRequest<{ viewerAccess: ViewerAccessState }>(request, `${site}/sharing`, { method: "PUT", body: { viewerAccess: choice } });
    setData({ ...shown, viewerAccess });
    return viewerAccess;
  });
  /** The server also moves the link to a new revision, so `load` has to follow. */
  const saveCommenters = (mainPolicy: MainCommentPolicy) => write(async () => {
    const saved = await sharingRequest<MainDiscussion>(request, discussionEndpoint, { method: "PATCH", body: { mainPolicy } });
    setDiscussion(saved);
    return saved;
  });
  return { data, discussion, busy: status === "saving", saved: status === "saved", failed, load, save, saveViewerAccess, saveCommenters,
    unavailable: !enabled || !current, loading: enabled && !current && !failed };
}
export type DocumentSharingController = ReturnType<typeof useDocumentSharing>;
