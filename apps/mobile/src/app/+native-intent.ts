import { takeFirstLink, takeLink } from "@/from-browser";

/** Which addresses from outside open a screen by themselves: only the sample states of a development build. A link to an artifact is
    checked first, and the app opens it once it has asked the server (`screens/from-browser.tsx`). Everything else leaves the app where it is, or starts it from the beginning. That includes the address that ends a sign-in, which
    Android hands to the whole app and not only to the browser that waits for it. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  if (__DEV__ && /^dev\.reslope\.app:\/+state\//.test(path)) return path;
  (initial ? takeFirstLink : takeLink)(path);
  return initial ? "/" : null;
}
