import { useEffect, useEffectEvent } from "react";
import { BackHandler } from "react-native";
import type { SignInProblem } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered, type CenteredProps } from "@/parts/centered";

interface Props {
  /** The server's, as people see it. */
  address: string;
  problem: SignInProblem;
  busy?: boolean;
  onOpen: () => void;
  onCancel: () => void;
}

/** The person came back from the browser and is not signed in. */
export function SignInWaiting({ address, problem, busy, onOpen, onCancel }: Props) {
  const cancel = useEffectEvent(onCancel);
  // Android's way back would close the app.
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => { cancel(); return true; });
    return () => back.remove();
  }, []);
  return (
    <Centered {...words(problem, address)}>
      <Button label={busy ? t("Signing in…") : waits(problem) ? t("Reopen") : t("Try again")} busy={busy} onPress={onOpen} />
      <Button quiet label={t("Cancel")} onPress={onCancel} />
    </Centered>
  );
}

/** Nothing went wrong. What came back was not for this attempt, or the browser was closed. */
const waits = ({ reason }: SignInProblem) => reason === "closed" || reason === "invalid-return";

/** What a person reads about a sign-in that did not work, and what helps. */
export function words(problem: SignInProblem, address: string): CenteredProps {
  switch (problem.reason) {
    case "closed":
    case "invalid-return": return { icon: "browser", title: t("Finish signing in"), text: t("{address} hasn’t approved this phone yet.", { address }) };
    case "no-browser": return { kind: "problem", icon: "problem", title: t("The browser didn’t open"),
      text: t("You sign in with this phone’s browser. Check that it has one and that it is turned on.") };
    case "declined": return { icon: "browser", title: t("You didn’t approve this phone"), text: t("Reslope needs your approval to open the library on {address}.", { address }) };
    case "offline": return { kind: "problem", icon: "no-answer", title: t("No answer from {address}", { address }),
      text: t("Check your connection, then sign in again.") };
    case "busy": return { kind: "problem", icon: "problem", title: t("Too many tries"),
      text: problem.retryAfter > 90 ? t("Try again in {count} minutes.", { count: Math.ceil(problem.retryAfter / 60) }) : t("Try again in a minute.") };
    case "expired": return { kind: "problem", icon: "problem", title: t("That took too long"), text: t("The approval is only good for a minute. Sign in again.") };
    case "signed-out": return { icon: "browser", title: t("Sign in again"), text: t("{address} no longer knows this phone.", { address }) };
    case "wrong-account": return { kind: "problem", icon: "problem", title: t("That’s another account"),
      text: t("Choose the account that you use for this library, then approve again.") };
    case "already-signed-in": return { icon: "browser", title: t("You’re already signed in"),
      text: t("The app has this account. Choose another one, then approve again.") };
    case "too-old": return { kind: "problem", icon: "outdated", title: t("This server runs an older Reslope"),
      text: t("The server has to be on version 0.3.3 or newer. Ask the person who runs it to update it. Until then, use it in your browser.") };
    case "storage": return { kind: "problem", icon: "problem", title: t("This phone couldn’t save your sign-in"),
      text: t("Make sure that it has free space, then sign in again.") };
  }
}
