import { Progress } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { useEffect, useState } from "react";
import { useNavigation } from "react-router";

/** With a quick server the next page is there before this time, and a line would only flicker. */
const PATIENCE = 300;

/** Says that the next page is on its way, over the page that is still shown. */
export function PageProgress() {
  const { t } = useUi();
  const waits = useNavigation().state !== "idle";
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => { setLate(true); }, PATIENCE);
    return () => { clearTimeout(timer); setLate(false); };
  }, [waits]);
  return <div role="status" className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-(--layer-toast)">
    {late && <><span className="sr-only">{t("Loading…")}</span><Progress label={t("Loading…")} /></>}
  </div>;
}
