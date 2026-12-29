import { useCallback, useEffect, useRef, useState } from "react";
import type { TemplateScope } from "@reslope/contracts/templates";

export const scopes = { builtin: "Built-in", personal: "Personal", workspace: "Workspace" } satisfies Record<TemplateScope, string>;
export const sharingWarning = "All workspace members can view and copy a separate snapshot, including every file and embedded value. The original keeps its access. Remove sensitive data first.";
export const privateNotice = "Only you can find this template. It uses this version even if you change the original later.";
export const copyNotice = "Copies include the files and embedded data. They start without connected accounts, saved app data or sharing settings.";
export const removalNotice = (scope: TemplateScope) => scope === "workspace"
  ? "The original and existing copies stay. Workspace access to the snapshot ends unless someone changed that access separately."
  : "This removes the template from your personal library. The original and existing copies stay.";

export const retainedNotice = "Workspace access to the snapshot was changed separately and remains in place. Review its sharing settings.";

export function templateProblem(error: unknown) {
  switch ((error as { status?: number } | null)?.status) {
    case 401: return "Sign in again to use templates.";
    case 403: return "You don’t have access to do that.";
    case 404: case 410: return "This template or its source is no longer available.";
    case 409: return "Something changed. Close this window and review the latest version.";
    case 400: case 422: return "Check the details and try again.";
    case 413: return "These files are too large for a template.";
    case 429: return "Too many requests. Try again in a moment.";
    default: return "Couldn’t confirm the result. Try again.";
  }
}

/** Key the answer by the query itself. Even a server that answers after cancellation cannot fill a new screen. */
export function useTemplateRead<T>(read: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const [turn, setTurn] = useState(0);
  const [answer, setAnswer] = useState<{ read: typeof read; turn: number; value?: T; problem?: string }>();
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    const timer = setTimeout(() => {
      void read(signal).then(value => { if (!signal.aborted) setAnswer({ read, turn, value }); },
        error => { if (!signal.aborted) setAnswer({ read, turn, problem: templateProblem(error) }); });
    }, delay);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [read, delay, turn]);
  const result = answer?.read === read && answer.turn === turn ? answer : undefined;
  const refresh = useCallback(() => setTurn(n => n + 1), []);
  return { value: result?.value, problem: result?.problem, refresh };
}

/** A retry of the same form reuses its id. Changing any field starts a new request. */
export function useTemplateWrite(newId: () => string) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
  const last = useRef<{ key: string; id: string }>(undefined), pending = useRef<AbortController>(undefined);
  useEffect(() => () => pending.current?.abort(), []);
  async function run<T>(body: unknown, send: (id: string, signal: AbortSignal) => Promise<T>, done: (result: T) => void) {
    if (pending.current) return;
    const key = JSON.stringify(body) ?? "";
    if (last.current?.key !== key) last.current = { key, id: newId() };
    const { signal } = pending.current = new AbortController();
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await send(last.current.id, signal);
      if (!signal.aborted) { last.current = undefined; done(result); }
    } catch (error) {
      if (!signal.aborted) setProblem(templateProblem(error));
    } finally {
      pending.current = undefined;
      if (!signal.aborted) setBusy(false);
    }
  }
  return { busy, problem, run };
}

/** Keep unusual filenames distinguishable even if cleaning them leaves the same visible name. */
export function reviewFile(path: string, cleanName: (text: string, limit: number) => string) {
  const name = cleanName(path, 1024);
  if (name === path && name && !/[\p{C}\p{Default_Ignorable_Code_Point}]/u.test(path)) return { name };
  const escaped = path.replace(/[^\x21-\x5b\x5d-\x7e]/gu, char => "\\u{" + char.codePointAt(0)!.toString(16) + "}");
  return { name, escaped };
}
