import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { ArtifactView } from "@/parts/artifact-view";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header, useTopSpace } from "@/parts/header";
import { Loading } from "@/parts/loading";
import { useReading, type Reading } from "@/screens/reading";

interface Props {
  library: Library;
  slug: string;
  title: string;
  /** Without it the newest one opens. */
  version?: string;
  onBack: () => void;
}

/** One artifact on the whole screen, with nothing of the app around it. */
export function ArtifactPage({ library, slug, title, version, onBack }: Props) {
  const { previewAddress, openInBrowser } = useData();
  const { address, shown, stopped, problem, reading } = useReading(async (signal, known) => {
    const ask = (which: Parameters<typeof previewAddress>[3]) => previewAddress(library, slug, signal, which);
    if (known) return ask({ version: known.versionId, binding: known.binding });
    const answer = await ask({ version });
    // The card can be old, and its version replaced since then.
    return version && !answer.ok && answer.reason === "missing" ? ask({}) : answer;
  });
  if (problem) {
    return (
      <View className="flex-1 bg-background">
        <Header title={problem === "missing" ? "" : title} />
        <Unopened problem={problem} library={library} onBack={onBack} onOpen={() => void reading.open()} />
      </View>
    );
  }
  return (
    <Screen>
      <Header title={title} hidden={!stopped} />
      {address && (
        <ArtifactView address={address.url} page={address.versionId} onShow={reading.shown} onStop={reading.stopped}
          onFail={why => void reading.failed(why)} onLink={link => openInBrowser(link)} />
      )}
      {!shown && !stopped && <View className="absolute inset-0 bg-background"><Loading label={title} /></View>}
    </Screen>
  );
}

/** An iPhone's web view fills the screen, and the system keeps the start of the page below the clock. Android's does not know
    how, so there the page has the screen below the clock. */
function Screen({ children }: { children: ReactNode }) {
  const top = useTopSpace();
  return <View className="flex-1 bg-background" style={Platform.OS === "android" && { paddingTop: top }}>{children}</View>;
}

function Unopened({ problem, library: { name, email, person }, onBack, onOpen }: { problem: NonNullable<Reading["problem"]>; library: Library; onBack: () => void; onOpen: () => void }) {
  switch (problem) {
    case "missing": return <Centered icon="missing" title={t("This artifact isn’t here")} text={t("It was deleted, or it isn’t shared with {email}.", { email: email || person })}><Button label={t("Back to the library")} onPress={onBack} /></Centered>;
    case "deadlink": return <Centered icon="missing" title={t("This page isn’t here")} text={t("A link in this artifact leads to a page that doesn’t exist.")}><Button label={t("Go to the first page")} onPress={onOpen} /></Centered>;
    case "unreachable": return <Centered icon="no-answer" title={t("{name} can’t be reached", { name })} text={t("Your phone may be offline, or the server may be down.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
    case "problem": return <Centered kind="problem" icon="problem" title={t("This artifact didn’t open")} text={t("The server had a problem. Try again in a moment.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
  }
}
