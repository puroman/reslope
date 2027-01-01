import { useEffect, useRef, type ReactNode } from "react";

/** One column of short sections, shared by Settings and the agent guide. */
export const pageColumn = "mx-auto grid w-[min(--spacing(160),100%)] grid-cols-[minmax(0,1fr)] gap-8 px-6 pt-5 pb-16 text-base text-foreground max-sm:px-4 sm:text-sm";

/** `opened` brings the section into view, for an address that names it. A section that arrives later does so then. */
export function PageSection({ id, title, about, opened = false, children }: {
  id: string; title: string; about?: ReactNode; opened?: boolean; children: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!opened) return;
    section.current?.scrollIntoView();
    section.current?.focus({ preventScroll: true });
  }, [opened]);
  const heading = id + "-title";
  return <section ref={section} id={id} tabIndex={-1} aria-labelledby={heading} className="grid min-w-0 scroll-mt-5 gap-2 outline-none">
    <h2 id={heading} className="m-0 text-base/6 font-medium sm:text-sm/5">{title}</h2>
    {about != null && <p className="m-0 -mt-1 mb-0.5 text-muted-foreground">{about}</p>}
    {children}
  </section>;
}
