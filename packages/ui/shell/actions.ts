import { useCallback, useRef, useState } from "react";
import { call } from "../reader/site-data";
import { useUi } from "../runtime";
import { sourceLink } from "./core/links";

type Services = { request: typeof fetch; navigate(path: string): void };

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
  const active = useRef(false);
  const flash = useCallback((message: string) => {
    announce(message);
    window.setTimeout(() => announce(null), 2400);
  }, []);
  const open = (id: string) => "/s/" + id;

  async function copyLink(id: string, href?: string) {
    const link = window.location.origin + path(href ?? open(id));
    try { await navigator.clipboard.writeText(link); flash(t("Link copied")); }
    catch { flash(link); }
  }
  async function fork(id: string, href: string) {
    if (active.current) return;
    active.current = true;
    try {
      const { version, share } = sourceLink(href);
      const result = await requestFork(io.request, id, version, share);
      flash(t("Saved as a new artifact"));
      io.navigate(open(result.slug));
    } catch (failure) {
      flash(failure instanceof Error && failure.message ? failure.message : t("Could not save a copy."));
    } finally { active.current = false; }
  }
  return { copyLink, fork, toast, flash };
}
