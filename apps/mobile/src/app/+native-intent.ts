/** Which addresses from outside open a screen: none yet, only the sample states of a development build. Everything else
    leaves the app where it is, or starts it from the beginning. That includes the address that ends a sign-in, which
    Android hands to the whole app and not only to the browser that waits for it. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  return __DEV__ && /^dev\.reslope\.app:\/+state\//.test(path) ? path : initial ? "/" : null;
}
