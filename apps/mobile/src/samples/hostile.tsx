import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { ArtifactView } from "@/parts/artifact-view";
import { Sheet } from "@/parts/sheet";

/** The page of `scripts/hostile.mjs`, with a line above it that says what came through. `as` is one of the runs there:
    `busy` leaves the app no time to answer the library, `library` and `bare` go around the part and ask for messages,
    `sheet` opens one over the page. */
export function Hostile() {
  const { address = "", as } = useLocalSearchParams<{ address: string; as: string }>();
  const { top } = useSafeAreaInsets();
  const [links, setLinks] = useState<string[]>([]);
  const [messages, setMessages] = useState(0);
  const [stops, setStops] = useState(0);
  useEffect(() => {
    if (as !== "busy") return;
    const timer = setInterval(() => { for (const end = Date.now() + 1500; Date.now() < end;); }, 1510);
    return () => clearInterval(timer);
  }, [as]);
  return (
    <View className="flex-1" style={{ paddingTop: top }}>
      <Text className="p-2 text-[13px] text-foreground">{`stops ${stops}, messages ${messages}, links ${links.length}: ${links.at(-1) ?? "none"}`}</Text>
      <Pressable className="p-2" onPress={() => router.back()}><Text className="text-foreground">Back</Text></Pressable>
      {as === "library" || as === "bare"
        ? <WebView source={{ uri: address }} originWhitelist={["*"]} onMessage={() => setMessages(count => count + 1)} />
        : <ArtifactView address={address} onLink={link => setLinks(all => [...all, link])} onStop={() => setStops(count => count + 1)} />}
      <Sheet open={as === "sheet"} onClose={() => {}} title="In front"><Text className="p-6 text-foreground">A sheet of the app</Text></Sheet>
    </View>
  );
}
