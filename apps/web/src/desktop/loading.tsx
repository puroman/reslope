import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { localeFor, translator } from "../i18n";

/** The wait that the app itself also gives a page before it says "Loading…", so that a quick page does not flash the text. */
const wait = 300;

/** Shown until the first answers of the server are there. The time counts from the start of the page load, so the text follows the app's own without a gap. */
export function Loading() {
  const [late, setLate] = useState(() => performance.now() >= wait);
  useEffect(() => {
    const timer = setTimeout(setLate, wait - performance.now(), true);
    return () => clearTimeout(timer);
  }, []);
  const t = translator(localeFor(navigator.language) ?? "en");
  return late && <p role="status" className="fixed inset-0 m-0 flex items-center justify-center gap-2 text-[13px]/[18px] text-(--color-text-secondary)">
    <Loader2 size={16} className="spin" aria-hidden /> {t("Loading…")}
  </p>;
}
