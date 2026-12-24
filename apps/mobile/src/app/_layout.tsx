import { NavigationBar } from "expo-navigation-bar";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import { addServer } from "@/connections";
import { DataProvider, type Data } from "@/data";
import "../global.css";

const ownServers: Data = { addServer };

export default function Layout() {
  return (
    <ThemeProvider value={useColorScheme() === "dark" ? DarkTheme : DefaultTheme}>
      <DataProvider value={ownServers}>
        <Stack />
      </DataProvider>
      <StatusBar style="auto" />
      <NavigationBar style="auto" />
    </ThemeProvider>
  );
}
