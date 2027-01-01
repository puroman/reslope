import { Waiting } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import { useEffect, useState } from "react";
import { localeFor, translator } from "../i18n";

/** The wait that the app itself also gives a page before it shows its placeholder, so that a quick page does not flash it. */
const wait = 300;

/** Shown until the first answers of the server are there, and drawn as the app's own placeholder, `.wait` in its app.css. The time counts from the start of the page load, so this one follows without a gap. */
export function Loading() {
  const [late, setLate] = useState(() => performance.now() >= wait);
  useEffect(() => {
    const timer = setTimeout(setLate, wait - performance.now(), true);
    return () => clearTimeout(timer);
  }, []);
  return late && <UiProvider t={translator(localeFor(navigator.language) ?? "en")} path={path => path}>
    {/* The placeholder has a delay of its own, which would come on top. */}
    <Waiting className="fixed inset-0 m-auto h-fit w-[min(--spacing(110),70vw)] translate-x-[20%] [animation-delay:0s]! [&_*]:[animation-delay:0s]!" />
  </UiProvider>;
}
