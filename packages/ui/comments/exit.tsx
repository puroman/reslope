import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const Leaving = createContext(false);
/** Whether the closest Exit is on its way out. */
export const useLeaving = () => useContext(Leaving);

/**
 * Keeps what it shows on the screen until its way out is over. Classes that start with `in-data-leaving:` say how it
 * leaves, and `starting:` how it comes. Both are transitions, so turning around halfway goes on from there. While it
 * leaves nothing in it can be pressed. Without a transition, as with reduced motion, it is gone at once.
 */
export function Exit({ children, hidden = false }: {
  children: ReactNode;
  /** Takes the children off the screen in the same way, but keeps their state. */
  hidden?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState<ReactNode>(null);
  const [away, setAway] = useState(false);
  const present = Boolean(children), leaving = !present || hidden;
  if (present && children !== last) setLast(children);
  if (!leaving && away) setAway(false);
  useLayoutEffect(() => {
    if (!leaving) return;
    let current = true;
    const moves = box.current?.getAnimations({ subtree: true }).filter(move => move instanceof CSSTransition) ?? [];
    void Promise.allSettled(moves.map(move => move.finished)).then(() => {
      if (!current) return;
      setAway(true);
      if (!present) setLast(null);
    });
    return () => { current = false; };
  }, [leaving, present]);
  return last !== null && <div ref={box} className={away ? "hidden" : "contents"} data-leaving={leaving || undefined} inert={leaving}>
    <Leaving value={leaving}>{last}</Leaving>
  </div>;
}
