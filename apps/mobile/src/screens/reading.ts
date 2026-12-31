import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { Copy } from "@/copies";
import type { OpenCopy } from "@/copy";
import type { Data, Unopened } from "@/data";
import { useOnReturn } from "@/screens/return";

const minute = 60_000;
/** An address lives this long, or shorter if the session ends. It is renewed a little before that, but never at once. */
const life = 30 * minute, early = 2 * minute, soonest = minute;

type Answer = Awaited<ReturnType<Data["previewAddress"]>>;
type PreviewAddress = Extract<Answer, { ok: true }>["address"];
/** Asks for the address of the newest version or of that one, and with the `binding` of an earlier answer to renew it. */
type Ask = (signal: AbortSignal, which: { version?: string; binding?: string }) => Promise<Answer>;
/** Asks whether the artifact is gone for this person, who still has the version open that they came for, or another one, or a copy. */
type Gone = (signal: AbortSignal, version?: string) => Promise<boolean>;
/** Asks whether a passcode would open the artifact that the server has just called missing. Nothing for a person who came with a share link. */
type Locked = ((signal: AbortSignal) => Promise<boolean>) | undefined;
/** What the phone keeps of the artifact, if that opens. */
type Kept = (why: Unopened | "pin") => Promise<{ copy: Copy; view: OpenCopy } | undefined>;

export interface Reading {
  /** Where the page loads from. A renewed one leaves the page as it is. */
  address?: PreviewAddress;
  /** Without the server, the copy that the phone keeps. There is no address then. */
  kept?: Awaited<ReturnType<Kept>>;
  /** A pinned page shown while its live version loads behind it. */
  preview?: Awaited<ReturnType<Kept>>;
  /** While the copy is open: the version that the server has, now that it answers again. */
  online?: string;
  /** The version that the person has chosen, themselves or with a card. Without it this is the newest. */
  version?: string;
  /** Another version than the one that the person came for has been open since then. */
  moved?: boolean;
  /** The page has begun to come. */
  shown: boolean;
  /** The system ended the page, which says so itself. */
  stopped: boolean;
  /** Why there is no page. `deadlink`: one is there, but not the one that a link in it leads to. `copy`: the phone cannot show what it keeps.
      `passcode`: the server asks for one. */
  problem?: Unopened | "deadlink" | "copy" | "passcode";
}

/** Keeps one artifact open: its address, for as long as the person reads, and what became of the page. The address is only here, in memory. */
export function createReading(ask: Ask, gone: Gone, locked: Locked, findCopy: Kept, version?: string) {
  const nothing: Reading = { shown: false, stopped: false };
  let reading = nothing;
  let running: AbortController | undefined;
  const first = version;
  let moved = false;
  /** For the question whether the artifact is gone, which takes no other's place. */
  const end = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let renewAt = Infinity, endsAt = 0;
  /** The person may not see this version any more, so its links lead nowhere. */
  let replaced = false;
  /** The page did not come from a fresh address, and has had its second one. */
  let again = false;
  let away = false;
  const listeners = new Set<() => void>();
  const set = (next: Reading) => {
    reading = moved ? { ...next, moved } : next;
    for (const listener of listeners) listener();
  };

  /** Asks nothing more, and takes no answer that is on its way. */
  function halt() {
    running?.abort();
    running = undefined;
    clearTimeout(timer);
  }

  /** Undefined if another question has taken its place. An answer that the phone slept through counts as none. */
  async function question(which: Parameters<Ask>[1]) {
    halt();
    const asked = Date.now(), mine = running = new AbortController(), answer = await ask(mine.signal, which);
    if (mine !== running) return;
    running = undefined;
    return Date.now() - asked > minute ? { ok: false as const, reason: "unreachable" as const } : answer;
  }

  /** The version that the person wants, or the newest if that one is gone: a card can be old. */
  async function wanted() {
    const answer = await question({ version });
    if (!version || !answer || answer.ok || answer.reason !== "missing") return answer;
    const newest = await question({});
    // Until then it stays the wanted one: a passcode may open it later.
    if (newest?.ok) version = undefined;
    return newest;
  }

  function wait(time: number) {
    renewAt = Date.now() + time;
    clearTimeout(timer);
    timer = setTimeout(() => void renew(), time);
  }

  function keep({ expiresAt }: PreviewAddress) {
    const said = expiresAt - Date.now();
    // Anything else means that the phone's clock is wrong.
    const left = said > 0 && said <= life ? said : life;
    endsAt = Date.now() + left;
    wait(Math.max(soonest, left - early));
  }

  function fail(problem: Reading["problem"]) {
    halt();
    renewAt = Infinity;
    set({ ...nothing, problem });
  }

  /** There is no page any more. The server says "not found" also of an artifact that a passcode opens. */
  async function refuse() {
    if (!locked) return fail("missing");
    halt();
    set(nothing);
    const mine = running = new AbortController(), asks = await locked(mine.signal);
    if (mine === running) fail(asks ? "passcode" : "missing");
  }

  /** The server gives no page, so the copy opens if there is one. */
  async function fallBack(why: Unopened, askAfter = minute) {
    halt();
    const mine = running = new AbortController(), kept = await findCopy(why);
    if (mine !== running) return;
    running = undefined;
    if (!kept) return fail(why);
    set({ ...nothing, kept });
    wait(askAfter);
  }

  /** A cached page can already be in use by the time the server replies. Never reset a reader's scroll or form. */
  function stay() {
    if (!reading.preview) return;
    // An edit keeps the copy in use, but the pending access check must still finish.
    clearTimeout(timer);
    set({ ...nothing, kept: reading.preview, shown: true, online: reading.address?.versionId });
    if (!running && !reading.online) wait(minute);
  }

  async function openPinned() {
    halt();
    set(nothing);
    const mine = running = new AbortController(), preview = await findCopy("pin");
    if (mine !== running) return;
    if (preview && (!version || preview.copy.version === version)) set({ ...nothing, preview });
    const answer = await wanted();
    if (answer) begin(answer);
  }

  /** From the first page, with a new address. */
  async function open() {
    set(nothing);
    const answer = await wanted();
    if (answer) begin(answer);
  }

  function begin(answer: Answer) {
    if (!answer.ok) {
      if (answer.reason === "missing") return void refuse();
      if (reading.preview) return stay();
      if (reading.kept) return wait(minute);
      return void fallBack(answer.reason);
    }
    if (reading.kept) return set({ ...reading, online: answer.address.versionId });
    keep(answer.address);
    replaced = false;
    moved ||= first !== undefined && answer.address.versionId !== first;
    set({ ...nothing, preview: reading.preview, address: answer.address, ...(version && { version }) });
  }

  /** Takes the page away if the artifact is gone. Anything on the way can say "not found", so only the server's own word counts. */
  async function look() {
    const { address, kept } = reading;
    if ((address || kept) && await gone(end.signal, moved ? undefined : address?.versionId) && reading.address === address && reading.kept === kept) return refuse();
  }

  /** With a copy open: whether the server is there again. The person goes on with the copy until they want the server's page. */
  async function askAgain() {
    const answer = await wanted();
    if (!answer) return;
    if (answer.ok) return set({ ...reading, online: answer.address.versionId });
    wait(minute);
    if (answer.reason === "missing") return look();
  }

  async function renew() {
    const { address, kept } = reading;
    if (running) return;
    if (kept) return askAgain();
    if (!address) return;
    let answer = await (replaced ? wanted() : question({ version: address.versionId, binding: address.binding }));
    // Only the newest version may be open to this person, and there is a newer one now.
    if (!replaced && answer && !answer.ok && answer.reason === "missing") answer = await wanted();
    if (!answer) return;
    if (!answer.ok) {
      wait(minute / 2);
      return answer.reason === "missing" ? look() : undefined;
    }
    keep(answer.address);
    // The person goes on with what is there, and also with how it is shown. The new version comes with the first link that leads nowhere.
    replaced = answer.address.versionId !== address.versionId;
    if (!replaced) set({ ...reading, address: { ...answer.address, uses: address.uses } });
  }

  return {
    now: () => reading,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open() {
      again = false;
      return open();
    },
    /** The server did not answer a moment ago: the copy opens at once, and then the server is asked again. */
    openCopy: () => fallBack("unreachable", 0),
    openPinned, stay,
    noPreview() {
      if (reading.preview) set({ ...reading, preview: undefined });
    },
    shown() {
      again = false;
      if (!reading.shown || reading.stopped) {
        const next = { ...reading, shown: true, stopped: false };
        delete next.preview;
        set(next);
      }
    },
    /** The page can be opened again at the same address. */
    stopped: () => reading.preview ? stay() : set({ ...reading, shown: false, stopped: true }),
    /** The view has no page. A page that the server does not have says little: only a new address tells whether the artifact is there. */
    async failed(why: Unopened) {
      if (reading.kept) return fail("copy");
      if (why !== "missing") return reading.preview ? stay() : fallBack(why);
      const { address, shown } = reading, good = !replaced && Date.now() < endsAt;
      set(nothing);
      const answer = await wanted();
      if (!answer) return;
      if (answer.ok && shown && good && answer.address.versionId === address?.versionId) return fail("deadlink");
      if (answer.ok && !shown && again) return fail("problem");
      again = true;
      begin(answer);
    },
    /** Another version, or the newest, takes the place of the page as soon as the server has said where it is. Otherwise the page stays, and
        this gives what the server said. Nothing if the page went on by itself meanwhile. */
    async choose(id?: string) {
      // The list still takes taps while it slides away. What brings the page back goes on.
      if (!reading.address) return;
      const answer = await question(id === undefined ? {} : { version: id });
      if (!answer) return;
      if (answer.ok) {
        version = id;
        again = false;
        return begin(answer);
      }
      // The question has taken the place of the next renewal.
      wait(Math.max(0, renewAt - Date.now()));
      return answer;
    },
    look,
    leave() { away = true; },
    /** The person came back to the app. The system may have cut what was loading, and the address may have ended. */
    comeBack() {
      if (!away) return;
      away = false;
      const { problem, shown, stopped, kept, online } = reading;
      if (problem ? problem === "unreachable" : !shown && !stopped) void open();
      else if (kept ? !online : Date.now() >= renewAt) void renew();
      else void look();
    },
    stop() { halt(); end.abort(); },
  };
}

/** An artifact for as long as its page is on the screen. */
export function useReading(ask: Ask, gone: Gone, locked: Locked, findCopy: Kept, version?: string, copyFirst?: boolean, fromPin?: boolean) {
  const [reading] = useState(() => createReading(ask, gone, locked, findCopy, version));
  useOnReturn(reading.comeBack);
  useEffect(() => {
    void (copyFirst ? reading.openCopy() : fromPin ? reading.openPinned() : reading.open());
    const { remove } = AppState.addEventListener("change", state => {
      if (state === "background") reading.leave();
    });
    return () => { remove(); reading.stop(); };
    // Only the first time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading]);
  return { ...useSyncExternalStore(reading.subscribe, reading.now), reading };
}
