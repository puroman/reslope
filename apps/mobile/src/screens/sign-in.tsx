import { shortAddress } from "@reslope/connections/check";
import { useState } from "react";
import { t } from "@/i18n";
import { Header } from "@/parts/header";
import { useAttempt } from "@/screens/attempt";
import { OpenLibrary } from "@/screens/open-library";
import { SignInWaiting } from "@/screens/sign-in-waiting";

interface Props {
  /** The person has a library and adds another one, on a page that can be closed. The first library just takes this one's place. */
  adding?: { /** Of the server that a link from the browser leads to. */ address?: string; onBrowser?: () => void; onCancel: () => void; onSignedIn: () => void };
}

/** From the address of a server to its library. */
export function SignIn({ adding }: Props) {
  const { attempt, open, cancel } = useAttempt(adding?.onSignedIn);
  const [address, setAddress] = useState(adding?.address ?? "");
  const step = !attempt?.problem ? (
    <OpenLibrary adding={adding !== undefined} linked={adding?.address} onBrowser={adding?.onBrowser} initialAddress={address} signingIn={attempt !== undefined} onFound={server => open(server)} />
  ) : (
    <SignInWaiting
      address={shortAddress(attempt.server)}
      problem={attempt.problem}
      busy={attempt.busy}
      onOpen={() => open(attempt.server)}
      onCancel={() => {
        setAddress(shortAddress(attempt.server));
        cancel();
      }}
    />
  );
  return <>{adding && <Header title={t("Add server")} onCancel={adding.onCancel} />}{step}</>;
}
