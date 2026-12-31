import { cleanName } from "@reslope/connections/names";
import { shortcutIcons, shortcutTiles, type ShortcutIcon as Icon } from "@reslope/contracts/launch";
import { useState } from "react";
import { AccessibilityInfo, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { Button } from "./button";
import { SwitchCard } from "./switch";

type Choice = { title: string; icon: Icon };
type Result = "requested" | "registered" | { registered: string };
interface Props {
  title: string;
  onClose: () => void;
  save: (input: Choice & { personalized: boolean }) => Promise<Result | "unsupported">;
}

const generic: Choice = { title: "Reslope", icon: "reslope" };
const labels = { reslope: t("Reslope ring"), blue: t("Blue graph"), green: t("Green check") };

/** Only local artwork, even for an artifact with its own cover. */
function Artwork({ icon, size }: { icon: Icon; size: number }) {
  const stroke = size / 12;
  return (
    <View className="items-center justify-center" style={{ width: size, height: size, borderRadius: size * 0.23, backgroundColor: shortcutTiles[icon] }}>
      {icon === "reslope" ? (
        <View className="rounded-full border-white" style={{ width: size * 0.55, height: size * 0.55, borderWidth: stroke }} />
      ) : icon === "blue" ? (
        <View className="flex-row items-end" style={{ direction: "ltr", gap: stroke }}>
          {[3, 5, 7].map(height => <View key={height} className="rounded-full bg-white" style={{ width: stroke * 1.4, height: stroke * height }} />)}
        </View>
      ) : (
        <View className="border-white" style={{ direction: "ltr", width: size * 0.52, height: size * 0.28, borderStartWidth: stroke, borderBottomWidth: stroke, transform: [{ translateY: -stroke / 2 }, { rotate: "-45deg" }] }} />
      )}
    </View>
  );
}

function Fields({ personal, busy, change }: { personal: Choice; busy: boolean; change: (next: Choice) => void }) {
  return (
    <>
      <View className="gap-1.5">
        <Text className="text-base font-medium text-foreground">{t("Shortcut name")}</Text>
        <TextInput accessibilityLabel={t("Shortcut name")} value={personal.title} onChangeText={value => change({ ...personal, title: value })}
          autoCorrect={false} autoComplete="off" disableFullscreenUI enterKeyHint="done" editable={!busy} maxLength={60}
          className="min-h-12 rounded-xl border border-border-field bg-card px-3.5 py-2 text-[16px] text-foreground focus:border-ring" />
      </View>
      <View className="gap-1.5">
        <Text className="text-base font-medium text-foreground">{t("Icon")}</Text>
        <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-3">
          {shortcutIcons.map(icon => (
            <Pressable key={icon} accessibilityRole="radio" accessibilityLabel={labels[icon]} aria-checked={personal.icon === icon}
              className={`rounded-2xl border-2 p-1 active:opacity-70 ${personal.icon === icon ? "border-foreground" : "border-transparent"}`}
              onPress={() => change({ ...personal, icon })}>
              <Artwork icon={icon} size={44} />
            </Pressable>
          ))}
        </View>
      </View>
    </>
  );
}

function heading(result?: Result) {
  if (!result) return t("Home Screen shortcut");
  return result === "requested" ? t("Shortcut requested") : t("Finish in Shortcuts");
}

function Guide({ result }: { result: Result }) {
  const entry = typeof result === "object" ? cleanName(result.registered, 100) : "";
  const steps = result !== "requested" ? [
    t("In Shortcuts, tap + and choose Reslope’s Open Artifact action."),
    entry ? t("Tap the Artifact field and select “{entry}”.", { entry }) : t("Tap the Artifact field and select the entry matching the preview."),
    t("Choose a name and icon in the shortcut’s menu. Open Details and tap Add to Home Screen."),
    t("Check the name and icon, then tap Add."),
  ] : [
    t("Confirm the request in your launcher to place the shortcut on your Home screen."),
    t("If you dismissed the prompt, you can request the shortcut again from the artifact menu."),
  ];
  return (
    <View className="gap-3">
      {steps.map((step, index) => (
        <View key={step} accessible className="flex-row gap-3">
          <Text className="text-base font-semibold text-accent-text">{index + 1}</Text>
          <Text className="shrink text-base text-foreground">{step}</Text>
        </View>
      ))}
    </View>
  );
}

/** Mount for one artifact. The name only enters the editor when the person opts in. */
export function ShortcutEditor({ title, onClose, save }: Props) {
  const { width, fontScale } = useWindowDimensions(), { top, bottom, left, right } = useSafeAreaInsets();
  const ios = Platform.OS === "ios", margin = Math.max(left, right) + 12;
  const wide = Math.min(width - margin * 2, 720) >= 600 * Math.max(1, fontScale);
  const [personal, setPersonal] = useState<Choice>(), [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>(), [result, setResult] = useState<Result>();
  const choice = personal ? { ...personal, title: cleanName(personal.title) } : generic;
  const close = () => { if (!busy) onClose(); };
  const change = (next?: Choice) => {
    setProblem(undefined);
    setPersonal(next);
  };
  const submit = async () => {
    if (busy || !choice.title) return;
    Keyboard.dismiss();
    setBusy(true);
    setProblem(undefined);
    let message: string;
    try {
      const outcome = await save({ ...choice, personalized: Boolean(personal) });
      if (outcome !== "unsupported") {
        setResult(outcome);
        AccessibilityInfo.announceForAccessibility(heading(outcome));
        return;
      }
      message = t("Home Screen shortcuts are unavailable here. Open the artifact in your browser, choose More → Create shortcut, then bookmark the page that opens.");
    } catch {
      message = t("Couldn’t prepare this shortcut. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
    setProblem(message);
    AccessibilityInfo.announceForAccessibility(message);
  };

  return (
    <Modal transparent animationType="fade" supportedOrientations={["portrait", "portrait-upside-down", "landscape"]} statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <KeyboardAvoidingView behavior={ios ? "padding" : undefined} className="flex-1 bg-black/50">
        <View collapsable={false} onAccessibilityEscape={close} accessibilityViewIsModal className="flex-1 items-center justify-center"
          style={{ marginTop: top + 12, marginBottom: bottom + 12, marginHorizontal: margin }}>
          <View className="w-full shrink overflow-hidden rounded-[24px] bg-sheet" style={{ maxWidth: wide ? 720 : 480 }}>
            <ScrollView key={result ? "guide" : "edit"} className="grow-0" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" alwaysBounceVertical={false}>
              <View className="gap-5 p-5">
                <Text accessibilityRole="header" className="text-center text-2xl font-semibold text-foreground">{heading(result)}</Text>
                <View className={wide ? "flex-row gap-6" : "gap-4"}>
                  <View accessible accessibilityLabel={t("{name}, {icon}", { name: choice.title, icon: labels[choice.icon] })}
                    className={`items-center justify-center gap-2 rounded-2xl bg-bg-active px-3 py-5 ${wide ? "w-52" : ""}`}>
                    <Artwork icon={choice.icon} size={wide ? 80 : 64} />
                    <Text className="text-center text-base font-medium text-foreground">{choice.title}</Text>
                  </View>
                  <View className={`gap-4 ${wide ? "flex-1" : ""}`}>
                    {result ? <>
                      <Guide result={result} />
                      <Button label={t("Done")} onPress={onClose} />
                    </> : <>
                      <View className="gap-4" pointerEvents={busy ? "none" : "auto"} accessibilityElementsHidden={busy} importantForAccessibility={busy ? "no-hide-descendants" : "auto"}>
                        <SwitchCard title={t("Personalize shortcut")} on={Boolean(personal)} onChange={on => change(on ? { title: cleanName(title), icon: "reslope" } : undefined)} />
                        {personal && <Fields personal={personal} busy={busy} change={change} />}
                        <Text className="text-[15px]/[21px] text-text-secondary">
                          {ios ? t("The name and icon can be seen in Shortcuts. You’ll choose the final Home Screen icon there.")
                            : t("Anyone who sees your Home screen can see the name and icon. Your launcher will ask for confirmation.")}
                        </Text>
                      </View>
                      {problem && <Text accessibilityRole="alert" className="text-base text-destructive">{problem}</Text>}
                      <View className="gap-1">
                        <Button label={problem ? t("Try again") : ios ? t("Prepare shortcut") : t("Request shortcut")} onPress={() => void submit()} busy={busy} disabled={!choice.title} />
                        <Button quiet label={t("Cancel")} onPress={close} disabled={busy} />
                      </View>
                    </>}
                  </View>
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
