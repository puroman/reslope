import { Directory, File, Paths } from "expo-file-system";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { openCopy } from "@/copy";
import { ArtifactView } from "@/parts/artifact-view";
import { Sheet } from "@/parts/sheet";
import { sender } from "@/request";
import { spaceStep } from "@/theme";

/** The page of `scripts/hostile.mjs`, with a line above it that says what came through. `as` is one of the runs there:
    `busy` leaves the app no time to answer the library, `library` and `bare` go around the part and ask for messages,
    `sheet` and `pulled` open one over the page, `gone` takes the page away after a while, and `renewed` has a button that
    gives the page its next address. With `framed-` before it the page is one with shared data, in the frame of the app's own page.
    `copy-save` keeps two copies, and `copy` and `copy-online` show them. */
export function Hostile() {
  const { address = "", as = "" } = useLocalSearchParams<{ address: string; as: string }>();
  return as === "copy-save" ? <Save from={new URL(address)} /> : as.startsWith("copy") ? <Kept address={address} /> : <Live />;
}

const copies = () => new Directory(Paths.document, "hostile");

/** Takes both copies from the runner, which then goes away. */
function Save({ from }: { from: URL }) {
  const [said, setSaid] = useState("Saving"), { origin, search } = from;
  useEffect(() => {
    void (async () => {
      if (copies().exists) copies().delete();
      for (const name of ["first", "second"]) {
        const folder = new Directory(copies(), name), take = async (file: string) => {
          const bytes = new Uint8Array(await (await sender(origin)(`${origin}/copies/${name}/${file}${search}`)).arrayBuffer());
          await new File(folder, file).write(bytes);
          return bytes;
        };
        folder.create({ intermediates: true });
        const { files } = JSON.parse(new TextDecoder().decode(await take("copy.json"))) as { files: unknown[] };
        for (const number of files.keys()) await take(String(number));
      }
      setSaid("Saved");
    })().catch(error => setSaid(String(error)));
  }, [origin, search]);
  return <Text className="p-20 text-foreground">{said}</Text>;
}

/** What the copies' pass opens, one after the other. After nothing at all an iPhone gives the next page the same view, which must not hold on to
    the page before it. The name of a step chooses its attempts. */
const steps = ["first", "swap", "", "again", "", "live", "", "bare", "", "last"];

/** One of the copies. Each button also makes the page smaller for a moment. */
function Kept({ address }: { address: string }) {
  const { top } = useSafeAreaInsets(), [step, setStep] = useState(0), [links, setLinks] = useState<string[]>([]), [stops, setStops] = useState(0), [failed, setFailed] = useState(""), [small, setSmall] = useState(false);
  const as = steps[step]!, name = as === "first" ? as : "second", { search } = new URL(address), query = as === "first" ? search : `${search}&only=${as}`;
  const copy = useMemo(() => {
    const found = openCopy(new Directory(copies(), name));
    // Without its policy a page has an origin, so the policy is what takes it away from the others.
    return found && { ...found, path: found.path + query, kept: as === "bare" ? found.kept.replace(/"content-security-policy":"[^"]*",/g, "") : found.kept };
  }, [name, query, as]);
  useEffect(() => {
    if (as) return;
    const timer = setTimeout(() => setStep(step + 1), 700);
    return () => clearTimeout(timer);
  }, [as, step]);
  const told = { onFail: setFailed, onLink: (link: string) => setLinks(all => [...all, link]), onStop: () => setStops(count => count + 1) };
  const buttons = {
    "Go on": () => {},
    Next: () => setStep(step + 1),
    // Out of its place first, as the app does it.
    Delete: () => { const folder = new Directory(copies(), name); folder.moveSync(new Directory(copies(), "trash")); new Directory(copies(), "trash").delete(); },
  };
  return (
    <View className="flex-1" style={{ paddingTop: top, paddingBottom: small ? spaceStep(30) : 0 }}>
      <Text className="p-2 text-plain-xs text-foreground">{`stops ${stops}, messages not measured, links ${links.length}: ${links.at(-1) ?? "none"}`}</Text>
      <View className="flex-row">{Object.entries(buttons).map(([label, act]) => <Pressable key={label} className="p-3" onPress={() => { act(); setSmall(true); setTimeout(() => setSmall(false), 400); }}><Text className="text-foreground">{label}</Text></Pressable>)}</View>
      {!!failed && <Text className="p-2 text-foreground">{`failed: ${failed}`}</Text>}
      {!as ? <Text className="text-foreground">Nothing open</Text> : as === "live" ? <ArtifactView address={address.replace(search, query)} page="live" {...told} />
        : copy ? <ArtifactView copy={copy} {...told} /> : <Text className="text-foreground">No such copy</Text>}
    </View>
  );
}

function Live() {
  const { address = "", as: run = "" } = useLocalSearchParams<{ address: string; as: string }>(), as = run.replace("framed-", "");
  const { top } = useSafeAreaInsets();
  const [links, setLinks] = useState<string[]>([]);
  const [messages, setMessages] = useState(0);
  const [stops, setStops] = useState(0);
  const [failed, setFailed] = useState("");
  const [renewed, setRenewed] = useState(false);
  useEffect(() => {
    if (as !== "busy") return;
    const timer = setInterval(() => { for (const end = Date.now() + 1500; Date.now() < end;); }, 1510);
    return () => clearInterval(timer);
  }, [as]);
  const [gone, setGone] = useState(false);
  const at = as === run ? undefined : new URL(address);
  // Nobody is signed in, so the requests go out without an account.
  const framed = at && { baseUrl: at.origin, slug: at.searchParams.get("run")!, binding: "reader", send: sender(at.origin), onUnable: () => setFailed("unable") };
  return (
    <View className="flex-1" style={{ paddingTop: top }}>
      <Text className="p-2 text-plain-xs text-foreground">{`stops ${stops}, messages ${messages}, links ${links.length}: ${links.at(-1) ?? "none"}`}</Text>
      <Pressable className="p-2" onPress={() => router.back()}><Text className="text-foreground">Back</Text></Pressable>
      {as === "renewed" && <Pressable className="p-2" onPress={() => setRenewed(true)}><Text className="text-foreground">Renew</Text></Pressable>}
      {!!failed && <Text className="p-2 text-foreground">{`failed: ${failed}`}</Text>}
      {gone ? <Text className="text-foreground">The page is gone</Text> : as === "library" || as === "bare"
        ? <WebView source={{ uri: address }} originWhitelist={["*"]} onMessage={() => setMessages(count => count + 1)} />
        : <ArtifactView address={renewed ? address.replace("~a/", "~b/") : address} page={framed ? "hostile" : address} shared={framed} onFail={setFailed} onShow={() => { if (as === "gone") setTimeout(() => setGone(true), 2500); }} onLink={link => setLinks(all => [...all, link])} onStop={() => setStops(count => count + 1)} />}
      <Sheet open={as === "sheet" || as === "pulled"} onClose={() => {}} title="In front"><Text className="p-6 text-foreground">A sheet of the app</Text></Sheet>
    </View>
  );
}
