import { useEffect, useRef, type MouseEvent } from "react";

/** For a button below a list that loads more of it: the keyboard goes on with the first new row, or with the list when none came
    and the button is gone. Answers what to call on a press. `rows` and `list` are selectors, and `busy` says that rows are on their way. */
export function useNextRow(list: string, rows: string, busy: boolean) {
  const pressed = useRef<{ button: HTMLElement; list: HTMLElement; last?: HTMLElement }>(undefined);
  useEffect(() => {
    if (!pressed.current) return;
    const { button, list, last } = pressed.current, found = [...list.querySelectorAll<HTMLElement>(rows)];
    const next = !last || last.isConnected ? found[last ? found.indexOf(last) + 1 : 0] : undefined;
    if (!next && busy) return;
    pressed.current = undefined;
    // Whoever has moved on meanwhile stays there.
    if (document.activeElement !== button && document.activeElement !== document.body) return;
    if (next) next.focus(); else if (!button.isConnected) list.focus({ preventScroll: true });
  });
  return ({ currentTarget: button }: MouseEvent<HTMLElement>) => {
    const place = button.closest<HTMLElement>(list);
    if (place) pressed.current = { button, list: place, last: [...place.querySelectorAll<HTMLElement>(rows)].at(-1) };
  };
}
