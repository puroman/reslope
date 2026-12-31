import { cleanName } from "@reslope/connections/names";
import type { CommentAttachment } from "@reslope/contracts/discussions/contracts";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text } from "react-native";
import type { CommentServer } from "@/data";
import { t } from "@/i18n";
import { fixedColor } from "@/theme";
import { Picture } from "@/parts/picture";

export type LoadPicture = CommentServer["picture"];
/** Shows a picture over the whole screen. */
export type OpenPicture = (picture: CommentAttachment, address: string, label: string) => void;

/** A picture in a comment, while that is `near`. Its place has the same size before it comes, and if it does not come or cannot be drawn. Then a tap asks again, and otherwise it opens the picture. */
export function Attached({ picture, near, load, onOpen }: { picture: CommentAttachment; near: boolean; load: LoadPicture; onOpen: OpenPicture }) {
  const { id, name, width, height } = picture;
  const [found, setFound] = useState<{ address?: string }>(), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!near) return;
    const stop = new AbortController();
    void load(id, stop.signal).catch(() => undefined).then(address => { if (!stop.signal.aborted) setFound({ address }); });
    return () => { stop.abort(); setFound(undefined); };
  }, [id, near, load, attempt]);
  const scale = Math.min(1, 280 / width, 320 / height), size = { width: width * scale, height: height * scale };
  const label = [t("Picture"), cleanName(name)].filter(Boolean).join(", "), place = "mt-1 min-h-11 max-w-full min-w-11 justify-center overflow-hidden rounded-lg border border-border bg-muted dark:bg-tone";
  // Two lines have to fit into the flattest place, however large the text is.
  const word = { numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: Math.max(44, size.height) / 40 };
  if (found && !found.address) return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${t("Try again")}`} onPress={() => setAttempt(attempt + 1)} className={`${place} active:opacity-60`} style={size}>
      <Text {...word} className="text-center text-plain-xs text-text-secondary">{t("Picture")}</Text>
      <Text {...word} className="text-center text-plain-xs font-medium text-foreground">{t("Try again")}</Text>
    </Pressable>
  );
  const address = found?.address;
  return (
    <Pressable accessibilityRole="imagebutton" accessibilityLabel={label} disabled={!address} onPress={() => address && onOpen(picture, address, label)} className={`${place} active:opacity-60`} style={size}>
      {address ? <Picture address={address} resizeMode="contain" style={{ width: "100%", height: "100%", backgroundColor: fixedColor("paper") }} onError={() => setFound({})} />
        : near && <ActivityIndicator colorClassName="accent-text-secondary" />}
    </Pressable>
  );
}
