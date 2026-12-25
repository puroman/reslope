import { shortAddress, type Found } from "@reslope/connections/check";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useData, type SigningIn, type SignInProblem } from "@/data";
import { t } from "@/i18n";
import { Header } from "@/parts/header";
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

interface Props {
  /** The person has a library and adds another one, on a page that can be closed. The first library just takes this one's place. */
  adding?: { onCancel: () => void; onSignedIn: () => void };
}

/** From the address of a server to its library. */
export function SignIn({ adding }: Props) {
  const { signIn } = useData();
  const [attempt, setAttempt] = useState<Attempt>();
  const [address, setAddress] = useState("");
  /** The attempt that is busy. A person who has given up wants to hear nothing more of it. */
  const current = useRef<SigningIn>(undefined);

  // Whoever has left the page has given up.
  useEffect(() => () => {
    current.current?.cancel();
    current.current = undefined;
  }, []);

  const open = async (next: Omit<Attempt, "busy">) => {
    // A second press can come before the button is drawn as busy.
    if (current.current) return;
    current.current = next.signingIn;
    setAttempt({ ...next, busy: true });
    const result = await next.signingIn.open();
    if (current.current !== next.signingIn) return;
    current.current = undefined;
    if (result.ok) return adding?.onSignedIn();
    setAttempt({ ...next, busy: false, problem: result });
    const { title, text } = words(result, shortAddress(next.server));
    AccessibilityInfo.announceForAccessibilityWithOptions(`${title}. ${text}`, { queue: true });
  };

  const step = !attempt?.problem ? (
    <OpenLibrary adding={adding !== undefined} initialAddress={address} signingIn={attempt !== undefined} onFound={server => void open({ server, signingIn: signIn(server) })} />
  ) : (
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
  return <>{adding && <Header title={t("Add server")} onCancel={adding.onCancel} />}{step}</>;
}
