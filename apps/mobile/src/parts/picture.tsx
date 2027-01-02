import { BRAND_COLOR, BRAND_MARK, markColor, type InstanceLook } from "@reslope/client";
import { useTheme } from "expo-router/react-navigation";
import Svg, { Path } from "react-native-svg";
import { useColors } from "@/theme";
import { Image, View, type ImageProps } from "react-native";

/** The only place that shows a picture. It takes addresses on this phone and no others, so nothing here can ask a server. */
export const Picture = ({ address, ...more }: Omit<ImageProps, "source"> & { address: string }) =>
  /^(file|data):/.test(address) && <Image source={{ uri: address }} resizeMethod="resize" fadeDuration={0} {...more} />;

/** The app's own mark, as `scripts/brand-assets.mjs` draws it. */
export const Mark = ({ className }: { className: string }) => <Image source={require("../../assets/shortcuts/reslope.png")} accessible={false} className={className} />;

/** The mark of a server in its accent, as in its browser icon. A server without a look of its own has the mark of Reslope. */
export function ServerMark({ look = {}, large }: { look?: InstanceLook; large?: boolean }) {
  const size = large ? 24 : 16;
  const mark = look.mark ?? BRAND_MARK, colors = useColors(), { dark } = useTheme();
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      className={`${large ? "size-11" : "size-7"} items-center justify-center rounded-full`} style={{ backgroundColor: colors[dark ? "bg-active" : "on-light"] }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        {typeof mark === "string" ? <Path d={mark} fill={markColor(look.color ?? BRAND_COLOR)} /> : mark.map(({ path, color }) => <Path key={path} d={path} fill={color} />)}
      </Svg>
    </View>
  );
}
