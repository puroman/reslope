import type { PreviewAddress } from "@reslope/contracts/browser";
import { NavigationBar } from "expo-navigation-bar";
import { Stack, useFocusEffect } from "expo-router";
import { useTheme } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import { useCallback, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { ArtifactView, type Edges } from "@/parts/artifact-view";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { isDark } from "@/parts/contrast";
import { Header, useTopSpace } from "@/parts/header";
import { useKeyboardHeight } from "@/parts/keyboard";
import { Loading } from "@/parts/loading";
import { Controls, useControls } from "@/screens/controls";
import { useReading, type Reading } from "@/screens/reading";

interface Props {
  library: Library;
  slug: string;
  title: string;
  /** Without it the newest one opens. */
  version?: string;
  /** To the library. */
  onBack: () => void;
  /** To where the person came from. */
  onLeave: () => void;
}

/** What an artifact can use of the server while the app shows it, by the server's names. */
const able: string[] = [];
/** Without a list there is nothing special about it. A name that the app does not know is something it cannot do. */
const opensHere = ({ uses = [] }: PreviewAddress) => uses.every(name => able.includes(name));

/** One artifact on the whole screen, with nothing of the app around it and one button over it. */
export function ArtifactPage({ library, slug, title, version, onBack, onLeave }: Props) {
  const { previewAddress, openInBrowser, openLink } = useData(), [edges, setEdges] = useState<Edges>();
  const { address, shown, stopped, problem, reading } = useReading(async (signal, known) => {
    const ask = (which: Parameters<typeof previewAddress>[3]) => previewAddress(library, slug, signal, which);
    if (known) return ask({ version: known.versionId, binding: known.binding });
    const answer = await ask({ version });
    // The card can be old, and its version replaced since then.
    return version && !answer.ok && answer.reason === "missing" ? ask({}) : answer;
  });
  // The card's version can be gone, so this names the one that the server has.
  const page = `/s/${encodeURIComponent(slug)}${version && address ? `?version=${encodeURIComponent(address.versionId)}` : ""}`;
  const elsewhere = address && !opensHere(address) && page, there = shown && !stopped && !problem, { open, setOpen, touched } = useControls(there);
  // Only in front: something else can lie above this page by now, and going back would close that.
  useFocusEffect(useCallback(() => {
    if (!elsewhere) return;
    openInBrowser(library.baseUrl, elsewhere);
    onLeave();
  }, [elsewhere, library, openInBrowser, onLeave]));
  if (problem) {
    return (
      <View className="flex-1 bg-background">
        <Bars />
        <Header title={problem === "missing" ? "" : title} />
        <Unopened problem={problem} library={library} onBack={onBack} onOpen={() => void reading.open()} />
      </View>
    );
  }
  return (
    <Screen edges={shown ? edges : undefined} onEscape={open ? () => setOpen(false) : onLeave}>
      <Bars edges={shown ? edges : undefined} />
      <Header title={title} hidden={!stopped} />
      {address && !elsewhere && (
        // Hears of a touch as the page does, and takes nothing from it.
        <View className="flex-1" onTouchStart={touched}>
          <ArtifactView address={address.url} page={address.versionId} onShow={reading.shown} onEdges={setEdges} onStop={reading.stopped}
            onFail={why => void reading.failed(why)} onLink={openLink} />
        </View>
      )}
      {there && <Controls library={library} slug={slug} title={title} page={page} edges={edges} open={open} setOpen={setOpen} onLeave={onLeave} />}
      {!shown && !stopped && <View className="absolute inset-0 bg-background"><Loading label={title} /></View>}
    </Screen>
  );
}

/** Makes the clock and Android's buttons light or dark as the page behind them needs it, and as the app has them without one. */
function Bars({ edges }: { edges?: Edges }) {
  const { dark } = useTheme(), [clock, buttons] = [edges?.top, edges?.bottom].map(color => (color ? isDark(color) : dark) ? "light" as const : "dark" as const);
  // Each screen of an iPhone has its own clock.
  return Platform.OS === "ios" ? <Stack.Screen options={{ statusBarStyle: clock }} /> : <><StatusBar style={clock} /><NavigationBar style={buttons} /></>;
}

/** An iPhone's web view fills the screen: the system keeps the start of the page below the clock and puts its color around it.
    Android's does not know how, so there the page has the screen below the clock and above the three buttons, if there are any,
    and the app continues its colors. It ends above the keyboard too, which would hide the field that the person types in. */
function Screen({ edges, onEscape, children }: { edges?: Edges; onEscape: () => void; children: ReactNode }) {
  const top = useTopSpace(), { bottom } = useSafeAreaInsets(), keyboard = useKeyboardHeight();
  // VoiceOver's gesture for back has to work from inside the page too, where nothing else hears it. If this view may collapse, the
  // system gets the page beside it and not in it.
  if (Platform.OS === "ios") return <View className="flex-1 bg-background" collapsable={false} onAccessibilityEscape={onEscape}>{children}</View>;
  // The line that stands for gestures needs less, and a page may run under that.
  const height = bottom > 40 ? bottom : 0;
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: top, paddingBottom: keyboard ? keyboard + bottom : height, ...(edges && { backgroundColor: edges.top }) }}>
      {children}
      <View className="absolute inset-x-0 bottom-0" style={{ height, backgroundColor: edges?.bottom }} />
    </View>
  );
}

function Unopened({ problem, library: { name, email, person }, onBack, onOpen }: { problem: NonNullable<Reading["problem"]>; library: Library; onBack: () => void; onOpen: () => void }) {
  switch (problem) {
    case "missing": return <Centered icon="missing" title={t("This artifact isn’t here")} text={t("It was deleted, or it isn’t shared with {email}.", { email: email || person })}><Button label={t("Back to the library")} onPress={onBack} /></Centered>;
    case "deadlink": return <Centered icon="missing" title={t("This page isn’t here")} text={t("A link in this artifact leads to a page that doesn’t exist.")}><Button label={t("Go to the first page")} onPress={onOpen} /></Centered>;
    case "unreachable": return <Centered icon="no-answer" title={t("{name} can’t be reached", { name })} text={t("Your phone may be offline, or the server may be down.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
    case "problem": return <Centered kind="problem" icon="problem" title={t("This artifact didn’t open")} text={t("The server had a problem. Try again in a moment.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
  }
}
