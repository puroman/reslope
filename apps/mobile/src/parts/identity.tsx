import { BRAND_COLOR, BRAND_MARK, markColor, type InstanceLook } from "@reslope/client";
import { useTheme } from "expo-router/react-navigation";
import { Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useData, type Library } from "@/data";
import { useColors } from "@/theme";
import { Icon } from "./icon";

const tones = [2, 4, 6, 1, 3, 7, 5, 0] as const;
const tintOf = (index: number) => `avatar-${tones[index]!}` as const;
const marks = ["collections", "browser", "server", "artifacts"] as const;
const tone = (value: string) => Math.abs([...value].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 0));

/** A server has the same symbol in the toolbar and the carousel, also with another account. */
const serverOf = ({ baseUrl }: Library) => tone(baseUrl) % tones.length;
const symbol = (server: number) => marks[server % marks.length]!;

export function ServerMark({ look, size = 28 }: { look: InstanceLook; size?: number }) {
  const mark = look.mark ?? BRAND_MARK, ink = useColors()["on-light"];
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      className="items-center justify-center rounded-full" style={{ width: size, height: size, backgroundColor: markColor(look.color ?? BRAND_COLOR) }}>
      <Svg width={size * 2 / 3} height={size * 2 / 3} viewBox="0 0 24 24">
        {typeof mark === "string" ? <Path d={mark} fill={ink} /> : mark.map(({ path, color }) => <Path key={path} d={path} fill={color} />)}
      </Svg>
    </View>
  );
}

export function useServerIcon(library: Library) {
  const colors = useColors(), { dark } = useTheme(), server = serverOf(library);
  const color = dark ? "foreground" : tintOf(server);
  const look = useData().accounts.looks?.get(library.baseUrl);
  return { name: symbol(server), color, tint: colors[color], look } as const;
}

export function Identity({ library }: { library: Library }) {
  const colors = useColors(), { person, email } = library, server = serverOf(library);
  const look = useData().accounts.looks?.get(library.baseUrl);
  const account = (tone(email || person) + 4) % tones.length, avatar = account === server ? (account + 1) % tones.length : account;
  const initials = (person.split("@")[0] || person).trim().split(/\s+/u).slice(0, 2).map(word => [...word][0]).join("").toUpperCase();
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      className="size-11 items-center justify-center rounded-full" style={!look && { backgroundColor: colors[tintOf(server)] }}>
      {look ? <ServerMark look={look} size={44} /> : <Icon name={symbol(server)} size={24} color="on-avatar" />}
      <View className="absolute -bottom-0.5 -right-1 size-5.5 items-center justify-center rounded-full border-2 border-background" style={{ backgroundColor: colors[tintOf(avatar)] }}>
        <Text allowFontScaling={false} numberOfLines={1} className="text-initials font-bold text-on-avatar">{initials}</Text>
      </View>
    </View>
  );
}
