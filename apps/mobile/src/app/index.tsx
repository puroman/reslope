import { Stack } from "expo-router";
import { addServer } from "@/connections";
import { OpenLibrary } from "@/screens/open-library";

export default function Index() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      {/* Checking the server, its messages and the sign-in come with the next piece. */}
      <OpenLibrary onContinue={address => void addServer(address).catch(() => {})} />
    </>
  );
}
