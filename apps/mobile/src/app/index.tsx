import { Stack } from "expo-router";
import { OpenLibrary } from "@/screens/open-library";

export default function Index() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <OpenLibrary />
    </>
  );
}
