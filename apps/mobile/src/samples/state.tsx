import { Link, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, type ReactElement } from "react";
import { LogBox, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DataProvider, type Data } from "@/data";
import { sampleData, servers } from "@/samples/data";
import { Account, HeaderAndIcons, Settings } from "@/samples/parts";
import { OpenLibrary } from "@/screens/open-library";

/** The states of the approved prototype that the app can show, by the prototype's names. */
export const states: Record<string, { screen: ReactElement; data?: Partial<Data> }> = {
  "first-address": { screen: <OpenLibrary /> },
  "first-typing": { screen: <OpenLibrary initialAddress={servers.team.host} /> },
  "settings-main": { screen: <Settings /> },
  "accounts-signout": { screen: <Account server={servers.team} signingOut /> },
  "header-and-icons": { screen: <HeaderAndIcons /> },
};

/** Shows the state in the link, for example `dev.reslope.app:/state/first-typing`. */
export function State() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const { width } = useWindowDimensions();
  const state = Object.hasOwn(states, name) ? states[name] : undefined;
  // A development warning would lie over the picture. The router loads this file at every start, so hide them only here.
  useFocusEffect(useCallback(() => {
    LogBox.ignoreAllLogs(true);
    return () => LogBox.ignoreAllLogs(false);
  }, []));
  return (
    // `scripts/shots.mjs` waits for this id and reads the width from it. A new key starts the next state from scratch.
    <View key={name} testID={`sample-state:${state ? name : ""}:${width}`} collapsable={false} className="flex-1 bg-background">
      <Stack.Screen options={{ animation: "none" }} />
      {state ? <DataProvider value={{ ...sampleData, ...state.data }}>{state.screen}</DataProvider> : <StateList unknown={name} />}
    </View>
  );
}

function StateList({ unknown }: { unknown: string }) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <ScrollView contentContainerClassName="px-5" contentContainerStyle={{ paddingTop: top + 24, paddingBottom: bottom + 24 }}>
      <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Sample states</Text>
      <Text className="mt-1 mb-3 text-base text-text-secondary">{`There is no state "${unknown}". These exist:`}</Text>
      {Object.keys(states).map(name => (
        <Link key={name} replace href={`/state/${name}`} className="min-h-12 py-3 text-base text-foreground">{name}</Link>
      ))}
    </ScrollView>
  );
}
