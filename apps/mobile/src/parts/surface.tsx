import { Host, HStack, Image, Spacer } from "@expo/ui/swift-ui";
import { background, contentShape, font, foregroundStyle, frame, glassEffect, shapes } from "@expo/ui/swift-ui/modifiers";
import type { ComponentProps } from "react";
import { Platform, StyleSheet } from "react-native";
import { corner, typeStep, useColors } from "@/theme";
import { icons, type IconName } from "./icons";

/** iPhone only: whether the page behind is light or dark, if that does not follow the phone. Glass and icons follow it. */
export type PageBehind = "light" | "dark";

const glass = Number.parseInt(String(Platform.Version), 10) >= 26;
/** It has its place already. Else iOS keeps it clear of the clock and the lower edge once more: after a turn the glass was cut, or nothing was drawn at all. */
const free = { ignoreSafeArea: "all", pointerEvents: "none" } as const;

/** What floats over a page lies on this. It fills its parent and keeps up with it while that changes its size. It takes no touches. */
export function Surface({ page }: { page?: PageBehind; flat?: boolean }) {
  // Half of what is highest without a menu. The ends of all that is lower are round by that.
  const colors = useColors(), cornerRadius = corner("panel");
  return (
    <Host {...free} colorScheme={page} style={StyleSheet.absoluteFill}>
      <HStack modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity }), glass
        // Dark glass alone is too light for its white icons where a dark page has a light part.
        ? glassEffect({ glass: { variant: "regular", ...(page === "dark" && { tint: colors.glass }) }, shape: "roundedRectangle", cornerRadius })
        : background(colors.card, shapes.roundedRectangle({ cornerRadius }))]}><Spacer /></HStack>
    </Host>
  );
}

/** An icon on a `Surface`. */
export function SurfaceIcon({ icon, page, size = 44 }: { icon: IconName; page?: PageBehind; size?: number }) {
  const colors = useColors(), square = { width: size, height: size };
  return (
    <Host {...free} colorScheme={page} style={square}>
      <HStack modifiers={glass ? [] : [foregroundStyle(colors.foreground)]}>
        <Image systemName={icons[icon] as ComponentProps<typeof Image>["systemName"]} modifiers={[font({ size: typeStep("xl").fontSize, weight: "medium" }), frame(square), contentShape(shapes.rectangle())]} />
      </HStack>
    </Host>
  );
}

/** The color of a text of React Native on a `Surface`. Glass follows the page behind it. */
export const useInk = (page?: PageBehind) => {
  const colors = useColors();
  return colors[glass && page ? page === "dark" ? "paper" : "ink" : "foreground"];
};
