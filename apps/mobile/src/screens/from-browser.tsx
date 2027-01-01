import { router } from "expo-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { isUsable, tellApart, useData, type Artifact, type Library } from "@/data";
import { accountsOf, closeBrowser, isOnTop, listenForLinks, type FromBrowser as Link } from "@/from-browser";
import { t } from "@/i18n";
import { isBusy } from "@/parts/busy";
import { Message } from "@/parts/message";
import { Sheet } from "@/parts/sheet";
import { hasFile } from "@/shares";

/** Opens the artifact of a link from the browser over the page that is there. The link chooses nothing that the person would have to choose: with several
    accounts it asks, and a server that is not here yet only stands in the field of "Add server". */
export function FromBrowser() {
  const { accounts: { libraries }, allowsHttp, openLibrary, openLinked, readDetails } = useData();
  const [asked, setAsked] = useState<{ link: Link; ids: string[]; open: boolean }>(), [loading, setLoading] = useState(false), work = useRef<AbortController>(undefined);
  const [answer, setAnswer] = useState<{ link: Link; id: string; card?: Artifact }>();
  /** Its library says what has to be done first, and the link ends there. */
  const start = (id: string) => {
    openLibrary(id);
    router.dismissTo("/");
  };
  const open = async (link: Link, library: Library) => {
    if (!isUsable(library, allowsHttp)) return start(library.id);
    const { signal } = work.current!;
    setLoading(true);
    const details = await readDetails(library, link.slug, signal, link.version);
    if (signal.aborted) return;
    setLoading(false);
    setAnswer({ link, id: library.id, card: details?.card });
  };
  /** The account can have ended with the question. A file from another app goes first. */
  const show = useEffectEvent(({ link: { slug, version, discussion }, id, card }: NonNullable<typeof answer>) => {
    const library = libraries.find(each => each.id === id);
    if (!library || isBusy() || hasFile()) return;
    if (!isUsable(library, allowsHttp)) return start(id);
    if (!discussion && isOnTop(id, slug, version)) return;
    // The page itself says why, if the server refuses or does not answer.
    openLinked(library, card ?? { slug, title: "" }, version, discussion);
  });
  useEffect(() => { if (answer) show(answer); }, [answer]);
  const choose = useEffectEvent(async (link: Link, ids: string[]) => {
    if (!link.added && isBusy()) return;
    const { signal } = work.current!;
    await closeBrowser();
    if (signal.aborted) return;
    const [first, more] = libraries.filter(({ id }) => ids.includes(id));
    if (first && !more && isUsable(first, allowsHttp)) void open(link, first);
    else if (first) setAsked({ link, ids, open: true });
    // Or the person has added another server than that of the link.
    else if (!link.added) router.navigate({ pathname: "/add-server", params: { address: link.link.server, link: link.text } });
  });
  useEffect(() => {
    const stop = listenForLinks(link => {
      work.current?.abort();
      setLoading(false);
      const { signal } = work.current = new AbortController();
      void accountsOf(link).then(ids => { if (!signal.aborted) void choose(link, ids); }, () => {});
    });
    return () => { stop(); work.current?.abort(); };
  }, []);
  const close = () => setAsked(before => before && { ...before, open: false });
  // Its system part goes once it is closed: an iPhone asks the last one in the window for the clock's color and the way to turn, and that has to be the page.
  useEffect(() => {
    if (!asked || asked.open) return;
    const timer = setTimeout(() => setAsked(undefined), 1_000);
    return () => clearTimeout(timer);
  }, [asked]);
  return (<>
    {loading && <Message text={t("Opening…")} stays onDone={() => {}} />}
    {asked && <Sheet open={asked.open} onClose={close} title={t("Open with")}>
      <View className="pb-2">
        {libraries.filter(({ id }) => asked.ids.includes(id)).map(library => (
          <Pressable key={library.id} accessibilityRole="button" className="min-h-14 justify-center px-6 py-2.5 active:bg-bg-active" onPress={() => {
            close();
            if (asked.open) void open(asked.link, library);
          }}>
            <Text className="text-base text-foreground">{library.name}</Text>
            <Text className="text-sm text-text-secondary">{tellApart(library, libraries)}</Text>
          </Pressable>
        ))}
      </View>
    </Sheet>}
  </>);
}
