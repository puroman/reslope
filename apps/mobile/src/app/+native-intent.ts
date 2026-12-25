import { returnAddress } from "@/connections";

/** Android hands the address that ends a sign-in to the whole app, not only to the browser that waits for it. It is no
    screen. If the app was closed meanwhile, it starts with this address, and nobody waits for it any more. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  // Also with more slashes, as an iPhone writes it.
  const [scheme, rest] = returnAddress.split("/");
  const returned = path.startsWith(scheme) && path.slice(scheme.length).replace(/^\/+/, "").split(/[/?#]/, 1)[0] === rest;
  return returned ? initial ? "/" : null : path;
}
