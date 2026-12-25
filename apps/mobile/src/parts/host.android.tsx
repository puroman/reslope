import { Host as NativeHost } from "@expo/ui/jetpack-compose";
import type { ComponentProps } from "react";
import { useColors } from "@/theme";

type Props = ComponentProps<typeof NativeHost>;

/** The theme as Material's color roles. Without it Compose draws in its own violet or in the wallpaper's colors. The seed
    covers the roles that no part uses yet. */
export function Host(props: Props) {
  const colors = useColors();
  return (
    <NativeHost
      seedColor={colors["accent-text"]}
      colorOverrides={{
        primary: colors.primary,
        onPrimary: colors["primary-foreground"],
        surface: colors.background,
        onSurface: colors.foreground,
        onSurfaceVariant: colors["text-secondary"],
        // Menus take the first, alerts and floating toolbars the second.
        surfaceContainer: colors.tone,
        surfaceContainerHigh: colors.tone,
        // A switch that is off: its track, then its outline and thumb.
        surfaceContainerHighest: colors["bg-active"],
        outline: colors["muted-foreground"],
        // The action in a snackbar. Its own property for this has no effect.
        inversePrimary: colors["on-tooltip"],
        error: colors.destructive,
      } as Props["colorOverrides"]}
      {...props}
    />
  );
}
