import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { isUsable, useData } from "@/data";
import { t } from "@/i18n";
import type { Choice, Result, Source } from "@/shortcuts";
import { ShortcutEditor } from "./shortcut-editor";

const Offer = createContext<((source: Source) => void) | undefined>(undefined);
export const useShortcut = () => useContext(Offer);
export const shortcutLabel = () => t("Add to Home Screen");

type Submit = (source: Source, choice: Choice, signal: AbortSignal) => Promise<Result>;

/** Lives above the list, so a disappearing card cannot strand the dialog. */
export function ShortcutProvider({ children, submit }: { children: ReactNode; submit: Submit }) {
  const [source, offer] = useState<Source>();
  const { accounts, allowsHttp } = useData();
  const current = source && accounts.libraries.includes(source.library) && isUsable(source.library, allowsHttp);
  if (source && !current) offer(undefined);
  return (
    <Offer.Provider value={offer}>
      {children}
      {current && <Editor source={source} dismiss={() => offer(undefined)} submit={submit} />}
    </Offer.Provider>
  );
}

function Editor({ source, dismiss, submit }: { source: Source; dismiss: () => void; submit: Submit }) {
  const [end] = useState(() => new AbortController());
  useEffect(() => () => end.abort(), [end]);
  return <ShortcutEditor title={source.title} onClose={dismiss} save={choice => submit(source, choice, end.signal)} />;
}
