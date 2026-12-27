import { countText } from "@reslope/contracts/i18n";
import { shortAddress } from "@reslope/connections/check";
import { useEffect, useRef, useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { Alert } from "@/parts/alert";
import { Group, GroupedPage } from "@/parts/groups";
import { Header } from "@/parts/header";
import { Message } from "@/parts/message";

/** One account: whose it is, on which server, and the way out. */
export function Account({ library: { id, name, person, email, baseUrl, insecure }, onSignedOut }: { library: Library; onSignedOut: () => void }) {
  const { serverRelease, openInBrowser, signOut, copies } = useData(), kept = copies.count(id);
  const [release, setRelease] = useState("…");
  const [step, setStep] = useState<"asking" | "leaving" | "failed">();
  const { width } = useWindowDimensions();
  /** Whoever has left the page is not taken to another one. */
  const here = useRef(true);

  useEffect(() => {
    here.current = true;
    void serverRelease(id).then(found => { if (here.current) setRelease(found ? `Reslope ${found}` : t("Not known")); });
    return () => { here.current = false; };
  }, [id, serverRelease]);

  const leave = async () => {
    setStep("leaving");
    const gone = await signOut(id);
    if (!here.current) return;
    if (gone) onSignedOut();
    else setStep("failed");
  };

  return (
    <>
      <Header title={name} />
      <GroupedPage top={(
        // A system list gives a view as much room as it asks for, so a long name would run off the screen.
        <View className="items-center" style={{ maxWidth: width - 40 }}>
          <View className="mb-3 size-16 items-center justify-center rounded-full bg-avatar-2" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Text allowFontScaling={false} className="text-2xl font-medium text-on-avatar">{[...person][0]?.toUpperCase()}</Text>
          </View>
          <Text className="text-center text-[20px]/[27px] font-semibold text-foreground">{person}</Text>
          {email !== "" && email !== person && <Text className="text-center text-[15px]/[21px] text-muted-foreground">{email}</Text>}
        </View>
      )}>
        <Group rows={[
          { title: t("Address"), value: shortAddress({ baseUrl, allowInsecureHttp: insecure }) },
          { title: t("Version"), value: release },
          { title: t("Open in browser"), opens: "browser", onPress: () => openInBrowser(baseUrl) },
        ]} />
        <Group rows={[{ id: "out", title: step === "leaving" ? t("Signing out…") : t("Sign out"), kind: "danger", onPress: () => { if (step !== "leaving") setStep("asking"); } }]} />
      </GroupedPage>
      <Alert open={step === "asking"} title={t("Sign out of {name}?", { name })} message={kept ? countText(t, kept, "{n} offline copy will be deleted from this phone.", "{n} offline copies will be deleted from this phone.") : t("Your artifacts stay on the server.")} action={t("Sign out")} danger onAction={() => void leave()} onCancel={() => setStep(undefined)} />
      {step === "failed" && <Message text={t("This phone couldn’t remove {name}. Make sure that it has free space, then try again.", { name })} onDone={() => setStep(undefined)} />}
    </>
  );
}
