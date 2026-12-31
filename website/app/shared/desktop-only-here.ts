declare global {
  interface Window {
    __reslopeOnlyHere?: boolean;
  }
}

/** Studio bridge replacement for apps/web/src/desktop/only-here.ts. */
export const onlyHere = () => Boolean(window.__reslopeOnlyHere);
