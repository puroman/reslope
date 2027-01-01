import { useEffect, useEffectEvent, useId, useRef, useState, type RefObject } from "react";
import { AtSign } from "lucide-react";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import type { MentionCandidatePage } from "@reslope/contracts/discussions/mention-types";
import { cn } from "../cn";
import { Button, Input, Pressable, Waiting } from "../design";
import { overlaySurface } from "../design/overlay";
import { bodyText, composerTool, quietText } from "./classes";
import { commentRequest } from "./comment-client";
import { typedMention } from "./core/mentions";
import { scopeQuery } from "./core/view";
import { useT } from "./locale";

const menuClass = cn("comment-mention-menu absolute bottom-[calc(100%+var(--space-2))] z-(--layer-overlay) grid max-h-[min(--spacing(65),40dvh)] w-[min(--spacing(70),70vw)] gap-1 data-inline:inset-x-0 data-inline:w-auto overflow-auto overscroll-contain p-1.5", overlaySurface, bodyText,
  "data-below:top-[calc(100%+var(--space-2))] data-below:bottom-auto");
type Person = MentionCandidatePage["items"][number];
const PAUSE = 180;

/** The menu opens over its button or the whole field, and under it where a card stands near the top of the window. */
const ROOM = 330;
const openToRoom = (menu: HTMLElement | null) => { menu?.toggleAttribute("data-below", (menu.offsetParent ?? menu).getBoundingClientRect().top < ROOM); };

/**
 * Finds a person for the text. Its button opens it with a field to search in. A name that is started in the text opens it
 * as well, and then the keyboard stays in the text: what is typed there after the @ is the search.
 */
export function MentionPicker({ endpoint, scope, shareToken, textarea, disabled, onInsert }: {
  endpoint: string; scope: CommentScope; shareToken?: string; textarea: RefObject<HTMLTextAreaElement | null>; disabled: boolean;
  onInsert: (person: Person, from: number, to: number) => void;
}) {
  const t = useT(), list = useId();
  /** The part of the text that the chosen name replaces. */
  const [place, setPlace] = useState<{ from: number; to: number; inline: boolean } | null>(null);
  /** Where the name began for which the reader closed the list. */
  const declined = useRef(-1);
  const [query, setQuery] = useState(""), [active, setActive] = useState(0), [attempt, setAttempt] = useState(0);
  const [last, setLast] = useState<{ to: string; answer: MentionCandidatePage | "failed" } | null>(null);
  const chosen = useRef<HTMLButtonElement>(null);
  const open = place !== null, inline = place?.inline === true, address = `${endpoint}/mentions?${new URLSearchParams({ ...scopeQuery(scope), q: query })}`;
  const answer = last?.to === address ? last.answer : null;
  const before = last && last.answer !== "failed" ? last.answer.items : [];
  const people = answer === "failed" ? [] : answer ? answer.items
    // While the answer is on its way, the last one shows whoever still fits.
    : inline ? before.filter(({ label }) => label.toLowerCase().includes(query.toLowerCase())) : [];
  /** Text after an @ that is nobody's name needs no list. */
  const shown = open && (!inline || !answer || answer === "failed" || people.length > 0);
  const status = !answer ? "" : answer === "failed" ? "Could not load the people."
    : answer.truncated ? "Type more to shorten the list." : people.length ? "" : "No matching person to mention.";
  function search(next: string) {
    setActive(0);
    setQuery(next);
  }
  useEffect(() => {
    if (!open) return;
    let current = true;
    const show = (answer: MentionCandidatePage | "failed") => { if (current) setLast({ to: address, answer }); };
    const timer = setTimeout(() => void commentRequest<MentionCandidatePage>(address, shareToken).then(show, () => show("failed")), PAUSE);
    return () => { current = false; clearTimeout(timer); };
  }, [open, address, shareToken, attempt]);
  useEffect(() => { chosen.current?.scrollIntoView({ block: "nearest" }); }, [active]);
  const pointed = shown && inline ? people[active] ? list + active : "" : null;
  useEffect(() => {
    const field = textarea.current;
    if (!field || pointed === null) return;
    const told = { "aria-autocomplete": "list", "aria-controls": list, ...(pointed && { "aria-activedescendant": pointed }) };
    for (const [name, value] of Object.entries(told)) field.setAttribute(name, value);
    return () => { for (const name of Object.keys(told)) field.removeAttribute(name); };
  }, [textarea, pointed, list]);

  function cancel() {
    if (inline) declined.current = place!.from;
    setPlace(null);
    textarea.current?.focus();
  }
  function choose(person: Person) {
    setPlace(null);
    onInsert(person, place!.from, place!.to);
  }
  /** Answers whether the key was meant for the list. */
  function press(event: KeyboardEvent) {
    // While a word is being composed, these keys belong to the input method.
    if (event.isComposing) return false;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) setActive(Math.max(0, Math.min(people.length - 1, active + step)));
    else if (event.key === "Escape") cancel();
    // On a button it presses that button.
    else if (event.key !== "Enter" || event.target instanceof HTMLButtonElement) return false;
    else if (people[active]) choose(people[active]);
    event.preventDefault();
    return true;
  }
  const pressInText = useEffectEvent((event: KeyboardEvent) => {
    if (!shown || !inline || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
    if (/^(Arrow(Left|Right)|Home|End)$/.test(event.key)) setPlace(null);
    return (event.key === "Escape" || people.length > 0) && press(event);
  });
  useEffect(() => {
    const field = textarea.current, mounted = new AbortController();
    const typed = (event: Event) => {
      if (event.target !== field || event instanceof InputEvent && event.isComposing) return;
      const to = field!.selectionStart, name = typedMention(field!.value, to);
      if (!name) declined.current = -1;
      const wanted = name && name.from !== declined.current;
      if (wanted) search(name.query);
      setPlace(wanted ? { from: name.from, to, inline: true } : null);
    };
    const { signal } = mounted;
    // At the document, so after React: a redraw before it would put the old text back into the field and lose the letter.
    for (const change of ["input", "compositionend"]) document.addEventListener(change, typed, { signal });
    // Before the form and the page hear the key: a chosen name is no line break, and Escape only closes the list.
    field?.addEventListener("keydown", event => { if (pressInText(event)) event.stopPropagation(); }, { signal });
    field?.addEventListener("blur", () => setPlace(now => now?.inline ? null : now), { signal });
    return () => mounted.abort();
  }, [textarea]);
  return <div className={inline ? undefined : "relative"}>
    <Button variant="ghost" size="sm" iconOnly className={composerTool} disabled={disabled} aria-expanded={open && !inline} aria-label={t("Mention someone")} onClick={() => {
      const { selectionStart: from, selectionEnd: to } = textarea.current!;
      search("");
      setPlace(open && !inline ? null : { from, to, inline: false });
    }}><AtSign /></Button>
    {shown && <div className={menuClass} data-inline={inline || undefined} ref={openToRoom}
      onKeyDown={event => { if (press(event.nativeEvent)) event.stopPropagation(); }}
      // A press on a name leaves the keyboard in the text.
      onPointerDown={event => { if (inline) event.preventDefault(); }}>
      {!inline && <Input autoFocus role="combobox" aria-label={t("Mention someone")} aria-controls={list} aria-expanded="true" aria-autocomplete="list"
        aria-activedescendant={people[active] ? list + active : undefined} value={query} placeholder={t("Search by name")}
        onChange={event => search(event.target.value)} />}
      <div id={list} className="grid" role="listbox" aria-label={t("People in this discussion")}>
        {people.map((person, index) => <Pressable key={person.userId} className="flex min-h-11 items-center gap-2 overflow-hidden rounded-lg px-2 text-left hover:bg-accent aria-selected:bg-accent sm:min-h-9 pointer-coarse:min-h-11" id={list + index} ref={index === active ? chosen : undefined} role="option"
          aria-selected={index === active} onClick={() => choose(person)}>
          <span aria-hidden="true" className="grid size-6 flex-none place-items-center rounded-full bg-(--color-bg-active)">{[...person.label][0]}</span>
          <span className="truncate">{person.label}</span>
        </Pressable>)}
      </div>
      {!answer && !people.length && <Waiting rows={2} className="px-2" />}
      {status && <small role="status" className={cn("px-2 py-1", quietText)}>{t(status)}</small>}
      {answer === "failed" && <Button size="sm" onClick={() => { setLast(null); setAttempt(attempt + 1); }}>{t("Try again")}</Button>}
      {!inline && <Button variant="ghost" size="sm" onClick={cancel}>{t("Cancel")}</Button>}
    </div>}
  </div>;
}
