import { useCallback, useEffect, useRef, useState } from "react";
import { byUrgency, wantsAnswer, type AskAnswer, type NotificationPage, type ReadableNotification } from "@reslope/contracts/notifications";
import { useUi } from "../runtime";
import { MARKED } from "./badge";

export type Show = "now" | "later" | "done";
/** What a person does with one that waits: answers it, puts it off, or leaves it as it is. */
export type Move = AskAnswer | "later" | "done";
type Cursor = NotificationPage["nextCursor"];

/** The part of the inbox that is on screen. `waiting` is the number in the sidebar: when it changes, somebody has asked something. */
export function useInbox(show: Show, waiting: number) {
  const { json } = useUi();
  const [page, setPage] = useState<{ items: ReadableNotification[]; next: Cursor } | null>(null);
  const [busy, setBusy] = useState(true), [failed, setFailed] = useState<(() => void) | null>(null);
  /** What was settled here keeps its place as one line, with a way back. */
  const [moves, setMoves] = useState<Record<string, Move>>({}), [problems, setProblems] = useState<Record<string, true>>({});
  const latest = useRef(0);

  const read = useCallback(async function read(after: Cursor = null) {
    const turn = ++latest.current;
    setBusy(true);
    setFailed(null);
    const query = new URLSearchParams({ show, ...(after && { before: String(after.time), id: after.id }) });
    const answer = await json<NotificationPage>(`/api/v1/notifications?${query}`).catch(() => null);
    if (turn !== latest.current) return;
    setBusy(false);
    if (!answer) return setFailed(() => () => void read(after));
    const found = answer.items.filter(item => item.available), there = new Set(found.map(({ id }) => id));
    setPage(old => ({ next: answer.nextCursor, items: [...(old?.items ?? []).filter(({ id }) => !there.has(id)), ...found] }));
  }, [json, show]);
  useEffect(() => { void (async () => { await read(); })(); }, [read, waiting]);

  const without = <T,>(id: string) => ({ [id]: _, ...rest }: Record<string, T>) => rest;
  /** Shows it at once, and takes it back if the server does not agree. */
  async function change(id: string, move: Move | null) {
    const before = moves[id];
    const set = (next?: Move) => setMoves(all => next ? { ...all, [id]: next } : without<Move>(id)(all));
    set(move ?? undefined);
    setProblems(without<true>(id));
    const place = `/api/v1/notifications/${encodeURIComponent(id)}/answer`;
    const done = await (move ? json(place, { method: "POST", body: typeof move === "string" ? { move } : move }) : json(place, { method: "DELETE" })).then(() => true, () => false);
    if (done) window.dispatchEvent(new Event(MARKED));
    else { set(before); setProblems(all => ({ ...all, [id]: true })); }
  }
  /** Opening one is reading it. */
  const markRead = useCallback((id: string) => {
    setPage(old => old && { ...old, items: old.items.map(item => item.id === id ? { ...item, readAt: item.readAt ?? Date.now() } : item) });
    void json("/api/v1/notifications", { method: "POST", body: { id } }).then(() => window.dispatchEvent(new Event(MARKED)), () => {});
  }, [json]);

  const items = page?.items ?? [], newest = (all: ReadableNotification[]) => all.sort((a, b) => b.createdAt - a.createdAt);
  const asks = items.filter(wantsAnswer), updates = newest(items.filter(item => !wantsAnswer(item)));
  return {
    busy, failed, moves, problems, change, markRead, loaded: page !== null,
    groups: show === "now" ? [asks.sort(byUrgency), updates] as const : [[], newest([...items])] as const,
    more: page?.next ? () => void read(page.next) : undefined,
  };
}
