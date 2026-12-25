import { NavigationBar } from "expo-navigation-bar";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Platform, useColorScheme } from "react-native";
import { addServer } from "@/connections";
import { DataProvider, type Data } from "@/data";
import { useColors } from "@/theme";
import "../global.css";

const ownServers: Data = { addServer };

/** A link that opens a screen puts the first screen below it, so there is a way back. */
export const unstable_settings = { anchor: "index" };

export default function Layout() {
  const base = useColorScheme() === "dark" ? DarkTheme : DefaultTheme;
  const colors = useColors();
  return (
    // The navigator draws these behind every screen, so nothing flashes in another color between two of them.
    <ThemeProvider value={{ ...base, colors: {
      primary: colors["accent-text"], background: colors.background, card: colors.background, text: colors.foreground,
      border: colors.border, notification: colors.destructive,
    } }}>
      <DataProvider value={ownServers}>
        <Stack screenOptions={{
          headerShown: false,
          headerTintColor: colors.foreground,
          headerShadowVisible: false,
          ...Platform.select({
            ios: { headerTransparent: true, headerBackButtonDisplayMode: "minimal" },
            // Material's title for a small top bar. The navigator's own theme names the medium family.
            android: { headerTitleStyle: { fontSize: 22, fontFamily: "sans-serif" } },
          }),
        }} />
      </DataProvider>
      <StatusBar style="auto" />
      <NavigationBar style="auto" />
    </ThemeProvider>
  );
}
