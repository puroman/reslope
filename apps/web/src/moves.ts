import type { ReactNode } from "react";

/** What the desktop app says about an artifact of the library on this computer, and the way into its window about Get and Send. */
export interface Move {
  /** The line in the menus. */
  line: ReactNode;
  /** Only if something is not finished. */
  word?: { text: string; loud: boolean; next: string };
  open(): void;
}

const nothing = () => undefined;
/** Only the desktop app has a library on this computer. */
export const useMoves = (): (slug: string) => Move | undefined => nothing;
