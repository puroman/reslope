import { useState } from "react";
import { Text, View } from "react-native";
import { useData, type Library as Shown } from "@/data";
import { t } from "@/i18n";
import { Centered } from "@/parts/centered";
import { Message } from "@/parts/message";
import { SwitchCard } from "@/parts/switch";

/** Until the app can list artifacts, it says whose library this is and nothing more. */
export function Library({ library: { name, insecure }, signedIn }: { library: Shown; /** The person has just signed in. */ signedIn?: boolean }) {
  const { allowsHttp, setAllowsHttp } = useData();
  const [message, setMessage] = useState(signedIn);
  if (insecure && !allowsHttp) {
    return (
      <Centered kind="warning" icon="unlocked" title={t("{name}’s address isn’t encrypted", { name })}
        text={t("Reslope doesn’t connect to unencrypted servers, because others on the network could read your pages and your sign-in.")}>
        <SwitchCard title={t("Allow unencrypted servers")} subtitle={t("For all servers.")} on={allowsHttp} onChange={setAllowsHttp} />
      </Centered>
    );
  }
  return (
    <View className="flex-1 items-center justify-center bg-background px-7">
      <Text accessibilityRole="header" className="text-center text-[28px]/[34px] font-semibold tracking-[-0.56px] text-foreground">{name}</Text>
      {message && <Message text={t("Signed in to {name}", { name })} onDone={() => setMessage(false)} />}
    </View>
  );
}
