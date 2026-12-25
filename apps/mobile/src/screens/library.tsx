import { useState } from "react";
import { Text, View } from "react-native";
import { tellApart, useData, type Library as Shown } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import type { MenuItem } from "@/parts/menu";
import { Message } from "@/parts/message";

interface Props {
  library: Shown;
  /** The person has just signed in. */
  signedIn?: boolean;
  onSettings: () => void;
}

/** Until the app can list artifacts, it says whose library this is and nothing more. */
export function Library({ library, signedIn, onSettings }: Props) {
  const { accounts: { libraries }, openLibrary, allowsHttp } = useData();
  const [message, setMessage] = useState(signedIn);
  const { name, person, email, insecure } = library, several = libraries.length > 1, whose = { name, person: email || person };
  const accounts: MenuItem[] = several
    ? libraries.map(each => ({ id: each.id, title: each.name, subtitle: tellApart(each, libraries), on: each.id === library.id, onPress: () => openLibrary(each.id) }))
    : [{ id: library.id, title: person, subtitle: email === person ? undefined : email, avatar: true, onPress: onSettings }];
  return (
    <View className="flex-1 bg-background">
      <Header title={name} menu={{
        label: name,
        about: several ? t("{name}, {person}. Switch server", whose) : t("{name}, {person}. Account and settings", whose),
        groups: [{ items: accounts }, { items: [{ title: t("Settings"), icon: "settings", onPress: onSettings }] }],
      }} />
      {insecure && !allowsHttp ? (
        <Centered kind="warning" icon="unlocked" title={t("{name}’s address isn’t encrypted", { name })}
          text={t("Reslope doesn’t connect to unencrypted servers, because others on the network could read your pages and your sign-in. You can allow them in Reslope’s settings.")}>
          <Button label={t("Open Reslope settings")} onPress={onSettings} />
        </Centered>
      ) : (
        <View className="flex-1 items-center justify-center px-7">
          <Text accessibilityRole="header" className="text-center text-[28px]/[34px] font-semibold tracking-[-0.56px] text-foreground">{name}</Text>
          {message && <Message text={t("Signed in to {name}", { name })} onDone={() => setMessage(false)} />}
        </View>
      )}
    </View>
  );
}
