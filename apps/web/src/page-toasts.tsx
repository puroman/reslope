import { useToast } from "@reslope/ui/design";
import { useEffect, useEffectEvent } from "react";
import { useLocation } from "react-router";
import { useUi } from "@reslope/ui/runtime";
import { lostChange } from "./account-watch";

/** A message that names its page, as `data.page`, goes when another page comes. What a page could not say before it was loaded again is said here. */
export function PageToasts() {
  const { toasts, close, add } = useToast(), { pathname } = useLocation(), { t } = useUi();
  const arrive = useEffectEvent(() => {
    for (const { id, data } of toasts) {
      const page = (data as { page?: string } | undefined)?.page;
      if (page && page !== pathname) close(id);
    }
  });
  useEffect(() => { arrive(); }, [pathname]);
  const recall = useEffectEvent(() => { if (lostChange()) add({ title: t("You were signed out, so your last change was not saved."), timeout: 0, priority: "high" }); });
  useEffect(() => { recall(); }, []);
  return null;
}
