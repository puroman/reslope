import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { AppState, ScrollView, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/parts/button";
import { sender } from "@/request";
import { digest, fileToSend, formBody } from "@/sending";
import { listenForShares, type Refusal, type Share } from "@/shares";

const PART = 4 * 1024 * 1024;

/** What came from another app, and whether all of it reaches a server: `address` is a server that answers with the SHA-256 of what it got.
    Until the app can publish such a file, this is the only place where it can be seen. */
export function ShareTrial() {
  const { address = "" } = useLocalSearchParams<{ address: string }>(), { top } = useSafeAreaInsets();
  const [got, setGot] = useState<Share | Refusal>(), [said, setSaid] = useState<string[]>([]);
  const say = (line: string) => setSaid(all => [...all, line]);
  useEffect(() => listenForShares(got => { setGot(got); setSaid([]); }), []);
  useEffect(() => AppState.addEventListener("change", now => say(now)).remove, []);
  useEffect(() => {
    void digest(new Blob(["Käse"])).then(hash => say(`text ${hash.slice(0, 8)} ${new URLSearchParams({ a: "b c", d: "ä" })}`), error => say(String(error)));
  }, []);

  async function send({ file, name, size }: Share) {
    const whole = fileToSend(file, { name, size }), begun = Date.now(), took = () => `${((Date.now() - begun) / 1000).toFixed(1)} s`;
    say(`phone ${await digest(whole)} ${took()}`);
    const post = async (query: string, message: object) => (await sender(address)(`${address}/${query}`, { method: "POST", ...message })).text();
    say(`form ${await post("form", await formBody({ mode: "file", file: whole }))} ${took()}`);
    let answer = "";
    for (let at = 0; at < size; at += PART) answer = await post(`part?at=${at}`, { body: whole.slice(at, at + PART) });
    say(`parts ${answer} ${took()}`);
  }

  return (
    <ScrollView className="flex-1 bg-background px-7" contentContainerStyle={{ paddingTop: top + 20 }}>
      <Text className="text-foreground">{!got ? "Waiting" : typeof got === "string" ? got : `${got.name} ${got.size}`}</Text>
      {typeof got === "object" && <Button label="Send" onPress={() => void send(got).catch(error => say(String(error)))} />}
      {said.map((line, index) => <Text key={index} className="text-foreground">{line}</Text>)}
    </ScrollView>
  );
}
