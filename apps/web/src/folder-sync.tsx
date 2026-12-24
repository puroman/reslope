import { useEffect } from "react";
import { useRevalidator } from "react-router";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { useUi } from "@reslope/ui/runtime";
import { FOLDERS_KEY, parseFolders } from "@reslope/contracts/folders";
import { readLocal, writeLocal } from "@reslope/ui/local-store";

export function FolderSync({ signInEnabled }: { signInEnabled: boolean }) {
  const { request } = useUi();
  const { revalidate } = useRevalidator();
  useEffect(() => {
    if (!signInEnabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const stored = readLocal(FOLDERS_KEY);
        if (!stored || !parseFolders(stored).folders.length) return;
        const session = await request("/api/v1/auth/me", { signal, cache: "no-store" });
        if (!session.ok || !(await session.json() as BrowserAccount).user || signal.aborted) return;
        const response = await request("/api/v1/me/folders/import", {
          method: "POST", headers: { "content-type": "application/json" }, body: stored, signal,
        });
        if (!response.ok || signal.aborted) return;
        if (readLocal(FOLDERS_KEY) === stored) writeLocal(FOLDERS_KEY, null);
        await revalidate();
      } catch { /* keep the local folders so the next load can retry */ }
    })();
    return () => controller.abort();
  }, [request, revalidate, signInEnabled]);
  return null;
}
