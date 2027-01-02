import type { InstanceLook } from "@reslope/client";
import { Text, View } from "react-native";
import { ServerMark } from "./picture";
import type { Library } from "@/data";
import { useColors } from "@/theme";

const tones = [2, 4, 6, 1, 3, 7, 5, 0] as const;
const tintOf = (index: number) => `avatar-${tones[index]!}` as const;
const tone = (value: string) => Math.abs([...value].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 0));

export function Identity({ library, look }: { library: Library; look?: InstanceLook }) {
  const colors = useColors(), { person, email } = library, avatar = (tone(email || person) + 4) % tones.length;
  const initials = (person.split("@")[0] || person).trim().split(/\s+/u).slice(0, 2).map(word => [...word][0]).join("").toUpperCase();
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden className="size-11">
      <ServerMark look={look} large />
      <View className="absolute -bottom-0.5 -right-1 size-5.5 items-center justify-center rounded-full border-2 border-background" style={{ backgroundColor: colors[tintOf(avatar)] }}>
        <Text allowFontScaling={false} numberOfLines={1} className="text-initials font-bold text-on-avatar">{initials}</Text>
      </View>
    </View>
  );
}
