import { shortAddress } from "@reslope/connections/check";
import { useState } from "react";
import { Text, View } from "react-native";
import { tellApart, useData, type Library as Shown } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import type { MenuItem } from "@/parts/menu";
import { Message } from "@/parts/message";
import { useAttempt } from "@/screens/attempt";
import { SignInWaiting } from "@/screens/sign-in-waiting";
import { SignedOut } from "@/screens/signed-out";

interface Props {
  library: Shown;
  /** The person has just signed in. */
  signedIn?: boolean;
  onAccount: () => void;
  onSettings: () => void;
}

/** Until the app can list artifacts, it says whose library this is and nothing more. */
export function Library({ library, signedIn, onAccount, onSettings }: Props) {
  const { accounts: { libraries, left }, openLibrary, allowsHttp } = useData();
  const [message, setMessage] = useState(signedIn);
  const { attempt, open, cancel } = useAttempt();
  const { id, name, baseUrl, person, email, insecure } = library, several = libraries.length > 1, whose = { name, person: email || person };
  // Without http nobody can sign in either, so that comes first.
  const refused = insecure && !allowsHttp, expired = library.expired && !refused;
  const again = () => open({ baseUrl, allowInsecureHttp: insecure, name }, id);

  const about = several ? t("{name}, {person}. Switch server", whose) : t("{name}, {person}. Account and settings", whose);
  const accounts: MenuItem[] = several
    ? libraries.map(each => ({ id: each.id, title: each.name, subtitle: tellApart(each, libraries), on: each.id === id, onPress: () => openLibrary(each.id) }))
    : expired ? [{ title: t("Sign in again"), subtitle: whose.person, icon: "warning", onPress: again }]
      : [{ id, title: person, subtitle: email === person ? undefined : email, avatar: true, onPress: onAccount }];

  let page;
  if (refused) page = (
    <Centered kind="warning" icon="unlocked" title={t("{name}’s address isn’t encrypted", { name })}
      text={t("Reslope doesn’t connect to unencrypted servers, because others on the network could read your pages and your sign-in. You can allow them in Reslope’s settings.")}>
      <Button label={t("Open Reslope settings")} onPress={onSettings} />
    </Centered>
  );
  else if (expired && attempt?.problem) page = <SignInWaiting address={shortAddress(attempt.server)} problem={attempt.problem} busy={attempt.busy} onOpen={again} onCancel={cancel} />;
  else if (expired) page = (
    <Centered kind="warning" icon="key" title={t("Sign in to {name} again", { name })} text={t("Your session has expired.")}>
      <Button label={attempt ? t("Signing in…") : t("Sign in")} busy={attempt !== undefined} onPress={again} />
    </Centered>
  );
  else page = (
    <View className="flex-1 items-center justify-center px-7">
      <Text accessibilityRole="header" className="text-center text-[28px]/[34px] font-semibold tracking-[-0.56px] text-foreground">{name}</Text>
      {message && !left && <Message text={t("Signed in to {name}", { name })} onDone={() => setMessage(false)} />}
    </View>
  );
  return (
    <View className="flex-1 bg-background">
      <Header title={name} menu={{
        label: name,
        about: expired ? `${about}. ${t("Your session has expired.")}` : about,
        warning: expired,
        groups: [{ items: accounts }, { items: [{ title: t("Settings"), icon: "settings", onPress: onSettings }] }],
      }} />
      {page}
      <SignedOut />
    </View>
  );
}
