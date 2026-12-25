import { shortAddress, type Found } from "@reslope/connections/check";
import { useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useData, type Library, type SigningIn, type SignInProblem } from "@/data";
import { OpenLibrary } from "@/screens/open-library";
import { SignInWaiting, words } from "@/screens/sign-in-waiting";

interface Attempt {
  server: Found;
  signingIn: SigningIn;
  /** The browser is open, or the app is asking the server what came back. */
  busy: boolean;
  /** Why the last try did not work. Without one, the address is still on the screen. */
  problem?: SignInProblem;
}

/** From the address of a server to its library. */
export function FirstRun({ onSignedIn }: { onSignedIn: (library: Library) => void }) {
  const { signIn } = useData();
  const [attempt, setAttempt] = useState<Attempt>();
  const [address, setAddress] = useState("");
  /** The attempt that is busy. A person who has given up wants to hear nothing more of it. */
  const current = useRef<SigningIn>(undefined);

  const open = async (next: Omit<Attempt, "busy">) => {
    // A second press can come before the button is drawn as busy.
    if (current.current) return;
    current.current = next.signingIn;
    setAttempt({ ...next, busy: true });
    const result = await next.signingIn.open();
    // Also after Cancel: if that came too late, the person is signed in.
    if (result.ok) {
      // By then the person may have started another one, which would go on behind the library.
      current.current?.cancel();
      current.current = undefined;
      return onSignedIn(result.value);
    }
    if (current.current !== next.signingIn) return;
    current.current = undefined;
    setAttempt({ ...next, busy: false, problem: result });
    const { title, text } = words(result, shortAddress(next.server));
    AccessibilityInfo.announceForAccessibilityWithOptions(`${title}. ${text}`, { queue: true });
  };

  if (!attempt?.problem) {
    return <OpenLibrary initialAddress={address} signingIn={attempt !== undefined} onFound={server => void open({ server, signingIn: signIn(server) })} />;
  }
  return (
    <SignInWaiting
      address={shortAddress(attempt.server)}
      problem={attempt.problem}
      busy={attempt.busy}
      onOpen={() => void open(attempt)}
      onCancel={() => {
        current.current = undefined;
        attempt.signingIn.cancel();
        setAddress(shortAddress(attempt.server));
        setAttempt(undefined);
      }}
    />
  );
}
