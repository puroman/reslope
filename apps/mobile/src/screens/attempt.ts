import { shortAddress, type Found } from "@reslope/connections/check";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useData, type SigningIn, type SignInProblem } from "@/data";
import { useBusy } from "@/parts/busy";
import { words } from "@/screens/sign-in-waiting";

export interface Attempt {
  server: Found;
  signingIn: SigningIn;
  /** The browser is open, or the app is asking the server what came back. */
  busy: boolean;
  /** Why the last try did not work. */
  problem?: SignInProblem;
}

/** One sign-in of a page, from the browser to what came back. It ends with the page. */
export function useAttempt(onSignedIn?: () => void) {
  const { signIn } = useData();
  const [attempt, setAttempt] = useState<Attempt>();
  useBusy(attempt !== undefined);
  /** The attempt that is busy. A person who has given up wants to hear nothing more of it. */
  const current = useRef<SigningIn>(undefined);

  // Whoever has left the page has given up.
  useEffect(() => () => {
    current.current?.cancel();
    current.current = undefined;
  }, []);

  const run = async (next: Omit<Attempt, "busy">) => {
    // A second press can come before the button is drawn as busy.
    if (current.current) return;
    current.current = next.signingIn;
    setAttempt({ ...next, busy: true });
    const result = await next.signingIn.open();
    if (current.current !== next.signingIn) return;
    current.current = undefined;
    if (result.ok) return onSignedIn?.();
    setAttempt({ ...next, busy: false, problem: result });
    const { title, text } = words(result, shortAddress(next.server));
    AccessibilityInfo.announceForAccessibilityWithOptions(`${title}. ${text}`, { queue: true });
  };

  return {
    attempt,
    /** Goes on with the attempt that is there, or starts one: with an id, for that library again. */
    open: (server: Found, again?: string) => { if (!current.current) void run(attempt ?? { server, signingIn: signIn(server, again) }); },
    cancel() {
      current.current = undefined;
      attempt?.signingIn.cancel();
      setAttempt(undefined);
    },
  };
}
