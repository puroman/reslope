import { useCallback, useRef, useState } from "react";
import { call } from "../reader/site-data";
import { useUi } from "../runtime";
import { removed, sourceLink } from "./core/links";

type Services = { request: typeof fetch; refresh(): void; navigate(path: string): void; forgetRecent?(slug: string): void };
type Target = { title: string; slug: string };

/** Copies an artifact. A failure carries the server's words, or none: the caller then has its own. */
async function requestFork(request: typeof fetch, slug: string, versionId?: string, shareToken?: string) {
  const result = await call<{ slug: string }>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/fork`, "", {
    method: "POST", body: versionId ? { source_version_id: versionId } : undefined, headers: shareToken ? { "x-artifact-share": shareToken } : undefined,
  });
  if (typeof result.slug !== "string") throw new Error();
  return result;
}

export function useSiteActions(io: Services) {
  const { path, t } = useUi();
  const [toast, announce] = useState<string | null>(null);
  const [deleteRequest, select] = useState<Target | null>(null);
  const [pending, deleting] = useState<string | null>(null);
  const [forking, copying] = useState<string | null>(null);
  const active = useRef(false);
  const flash = useCallback((message: string) => {
    announce(message);
    window.setTimeout(() => announce(null), 2400);
  }, []);
  const endpoint = (id: string) => "/api/v1/artifacts/" + id;
  const open = (id: string) => "/s/" + id;

  async function copyLink(id: string, href?: string) {
    const link = window.location.origin + path(href ?? open(id));
    try { await navigator.clipboard.writeText(link); flash(t("Link copied")); }
    catch { flash(link); }
  }
  async function fork(id: string, href: string) {
    if (active.current) return;
    active.current = true;
    copying(id);
    try {
      const { version, share } = sourceLink(href);
      const result = await requestFork(io.request, id, version, share);
      flash(t("Saved as a new artifact"));
      io.navigate(open(result.slug));
    } catch (failure) {
      flash(failure instanceof Error && failure.message ? failure.message : t("Could not save a copy."));
    } finally { active.current = false; copying(null); }
  }
  async function rename(id: string, title: string, previous: string) {
    if (!title || previous === title) return;
    try {
      const headers = { "content-type": "application/json" };
      const result = await io.request(endpoint(id), { method: "PATCH", headers, body: JSON.stringify({ title }) });
      const data = await result.json().catch(() => null);
      if (!result.ok) throw new Error(data?.error || t("Could not rename the artifact."));
      flash(t("Renamed"));
      io.refresh();
    } catch (failure) { flash(failure instanceof Error ? failure.message : t("Could not rename the artifact.")); }
  }
  async function confirmDelete() {
    if (pending || !deleteRequest) throw new Error(t("Could not delete the artifact."));
    const id = deleteRequest.slug;
    deleting(id);
    try {
      const result = await io.request(endpoint(id), { method: "DELETE" });
      if (!removed(result.ok, result.status)) throw new Error();
      io.forgetRecent?.(id);
      flash(t("Deleted"));
      io.refresh();
    } catch { throw new Error(t("Could not delete the artifact.")); }
    finally { deleting(null); }
  }
  return { copyLink, rename, fork, forking, toast, flash, pending, deleteRequest, confirmDelete,
    remove: (slug: string, title: string) => select({ slug, title }), cancelDelete: () => select(null) };
}
