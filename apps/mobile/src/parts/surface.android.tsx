import { View } from "react-native";
import { useColors } from "@/theme";
import { Icon } from "./icon";
import type { IconName } from "./icons";

/** A plain view in the app's own color. Its line shows where a dark one ends over a dark page, and a light one has its shadow for that. `elevation` can
    be seen through it while it fades. */
export const Surface = () => <View pointerEvents="none" className="absolute inset-0 rounded-[28px] border border-border bg-tone dark:border-border-strong" style={{ boxShadow: "0 1px 4px rgba(0, 0, 0, 0.3)" }} />;

export const SurfaceIcon = ({ icon, size = 48 }: { icon: IconName; size?: number }) => <View style={{ width: size, height: size }} className="items-center justify-center"><Icon name={icon} /></View>;

export const useInk = () => useColors().foreground;
