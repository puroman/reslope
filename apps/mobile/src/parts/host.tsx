import { Host as NativeHost } from "@expo/ui";
import type { ComponentProps } from "react";
import { useColors } from "@/theme";

/** Holds the system's own parts among React Native views and gives them the app's colors. */
export function Host(props: ComponentProps<typeof NativeHost>) {
  return <NativeHost seedColor={useColors()["accent-text"]} {...props} />;
}
