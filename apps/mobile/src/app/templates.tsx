import { shortAddress } from "@reslope/connections/check";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { isUsable, useData, type Library } from "@/data";
import { useLibraryLook } from "@/theme";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Pane } from "@/parts/pane";
import { useAttempt } from "@/screens/attempt";
import { reloadFeeds } from "@/screens/feed";
import { SignInWaiting } from "@/screens/sign-in-waiting";
import { TemplatePage } from "@/screens/templates";

/** A list, a choice from it, or a source on the library that was open at the time. */
export default function Templates() {
  const { library, id, workspace, slug } = useLocalSearchParams<{ library: string; id?: string; workspace?: string; slug?: string }>();
  const { accounts: { current }, allowsHttp } = useData();
  const [opened] = useState(current);
  useLibraryLook(opened);
  if (!opened || !current || opened.id !== library || current.id !== library || current.baseUrl !== opened.baseUrl ||
      !isUsable(opened, allowsHttp)) return <Redirect href="/" />;
  // Keep the editor mounted, hidden and tied to the same account while the person signs in again.
  return <View className="flex-1 bg-background">
    <Pane shown={!current.expired}>
      <TemplatePage key={JSON.stringify([library, id, workspace, slug])} library={opened} id={id} workspace={workspace} slug={slug}
        select={(id, workspace) => router.push({ pathname: "/templates", params: { library, id, workspace } })}
        close={router.back}
        created={({ title, slug }, kind) => {
          reloadFeeds();
          router.replace({ pathname: "/artifact/[slug]", params: { library, slug, title, kind, published: "1" } });
        }} />
    </Pane>
    {current.expired && <Resume library={current} />}
  </View>;
}

function Resume({ library: { id, baseUrl, insecure, name } }: { library: Library }) {
  const { attempt, open, cancel } = useAttempt();
  const again = () => open({ baseUrl, allowInsecureHttp: insecure, name }, id);
  if (attempt?.problem) return <SignInWaiting address={shortAddress(attempt.server)} problem={attempt.problem} busy={attempt.busy} onOpen={again} onCancel={cancel} />;
  return <Centered kind="warning" icon="key" title={t("Sign in to {name} again", { name })} text={t("Your session has expired. Your changes are still here.")}>
    <Button label={attempt ? t("Signing in…") : t("Sign in")} busy={Boolean(attempt)} onPress={again} />
  </Centered>;
}
