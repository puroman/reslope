import { NavigationBar } from "expo-navigation-bar";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Platform, useColorScheme } from "react-native";
import { loadAccounts, openLibrary, signInTo, useAccounts } from "@/accounts";
import { checkServer } from "@/connections";
import { DataProvider } from "@/data";
import { t } from "@/i18n";
import { setAllowsHttp, useAllowsHttp } from "@/settings";
import { useColors } from "@/theme";
import "../global.css";

/** A link that opens a screen puts the first screen below it, so there is a way back. */
export const unstable_settings = { anchor: "index" };

void loadAccounts();

export default function Layout() {
  const base = useColorScheme() === "dark" ? DarkTheme : DefaultTheme;
  const colors = useColors();
  const allowsHttp = useAllowsHttp(), accounts = useAccounts();
  // The system shows its start screen until there is a page.
  if (!accounts) return null;
  return (
    // The navigator draws these behind every screen, so nothing flashes in another color between two of them.
    <ThemeProvider value={{ ...base, colors: {
      primary: colors["accent-text"], background: colors.background, card: colors.background, text: colors.foreground,
      border: colors.border, notification: colors.destructive,
    } }}>
      <DataProvider value={{ checkServer, signIn: signInTo, accounts, openLibrary, allowsHttp, setAllowsHttp }}>
        <Stack screenOptions={{
          headerShown: false,
          headerTintColor: colors.foreground,
          headerShadowVisible: false,
          ...Platform.select({
            ios: { headerTransparent: true, headerBackButtonDisplayMode: "minimal", scrollEdgeEffects: { top: "soft" } },
            // Material's title for a small top bar. The navigator's own theme names the medium family.
            android: { headerTitleStyle: { fontSize: 22, fontFamily: "sans-serif" } },
          }),
        }}>
          <Stack.Screen name="welcome" options={{ animation: "none" }} />
          {/* On an iPhone a page that covers the others keeps the title that it opens with. */}
          <Stack.Screen name="add-server" options={{ presentation: "fullScreenModal", headerShown: true, title: t("Add server") }} />
        </Stack>
      </DataProvider>
      <StatusBar style="auto" />
      <NavigationBar style="auto" />
    </ThemeProvider>
  );
}
