import { useState } from "react";
import { t } from "@/i18n";
import { Message } from "@/parts/message";
import { OpenLibrary } from "@/screens/open-library";

/** Until the app can sign in, it only says that it could use the server. */
export default function FirstRun() {
  const [usable, setUsable] = useState<{ name: string }>();
  return (
    <>
      <OpenLibrary onFound={({ name }) => setUsable({ name })} />
      {usable && <Message text={t("The app can use {name}. It can’t sign in yet.", usable)} onDone={() => setUsable(undefined)} />}
    </>
  );
}
