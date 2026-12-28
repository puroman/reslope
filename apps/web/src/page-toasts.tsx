import { useToast } from "@reslope/ui/design";
import { useEffect, useEffectEvent } from "react";
import { useLocation } from "react-router";

/** A message that names its page, as `data.page`, goes when another page comes. */
export function PageToasts() {
  const { toasts, close } = useToast(), { pathname } = useLocation();
  const arrive = useEffectEvent(() => {
    for (const { id, data } of toasts) {
      const page = (data as { page?: string } | undefined)?.page;
      if (page && page !== pathname) close(id);
    }
  });
  useEffect(() => { arrive(); }, [pathname]);
  return null;
}
