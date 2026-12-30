import { useEffect } from "react";

let open = 0;

/** Whether a question, a sheet, a sign-in or a file on its way is before the person. Nothing from outside may cover or replace it. */
export const isBusy = () => open > 0;

export function useBusy(active = true) {
  useEffect(() => {
    if (!active) return;
    open++;
    return () => { open--; };
  }, [active]);
}
