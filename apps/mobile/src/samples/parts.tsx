import { useState } from "react";
import { Text, View } from "react-native";
import { Alert } from "@/parts/alert";
import { Group, GroupedPage } from "@/parts/groups";
import { Header } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { icons, type IconName } from "@/parts/icons";
import { servers } from "./data";
import { useMarker } from "./marker";

// These show the parts as the prototype uses them. The real screens replace them. A row whose screen does not exist does nothing.
const nothing = () => {};

export function Settings() {
  const [unencrypted, setUnencrypted] = useState(false);
  return (
    <>
      <Header title="Settings" />
      <GroupedPage>
        <Group title="Servers" rows={[
          ...Object.entries(servers).map(([id, { name, email }]) => ({ id, title: name, subtitle: email, opens: "screen" as const, onPress: nothing })),
          { title: "Add server", icon: "add", kind: "action", onPress: nothing },
        ]} />
        <Group rows={[
          { title: "Offline storage", value: "616 MB of 1 GB", opens: "choice", onPress: nothing },
          { title: "Library layout", value: "Large covers", opens: "choice", onPress: nothing },
          { title: "Appearance", value: "System", opens: "choice", onPress: nothing },
        ]} />
        <Group
          rows={[{ title: "Allow unencrypted servers", on: unencrypted, onChange: setUnencrypted }]}
          footer="Without encryption, anyone on the network between this phone and the server can read your pages and your sign-in."
        />
        <Group rows={["Help", "Report a problem", "Licences"].map(title => ({ title, onPress: nothing }))} footer="Reslope 0.5.0" />
      </GroupedPage>
    </>
  );
}

export function Account({ server: { name, host, person, email, version }, signingOut }: { server: typeof servers.team; signingOut: boolean }) {
  const [asking, setAsking] = useState(signingOut);
  const close = () => setAsking(false);
  const marker = useMarker("accounts-signout");
  return (
    <>
      <Header title={name} />
      <GroupedPage top={(
        <View className="items-center">
          <View className="mb-3 size-16 items-center justify-center rounded-full bg-avatar-2" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Text className="text-2xl font-medium text-on-avatar">{person[0]}</Text>
          </View>
          <Text className="text-[20px]/[27px] font-semibold text-foreground">{person}</Text>
          <Text className="text-[15px]/[21px] text-muted-foreground">{email}</Text>
        </View>
      )}>
        <Group rows={[
          { title: "Address", value: host },
          { title: "Version", value: `Reslope ${version}` },
          { title: "Open in browser", opens: "browser", onPress: nothing },
        ]} />
        <Group rows={[{ title: "Sign out", kind: "danger", onPress: () => setAsking(true) }]} />
      </GroupedPage>
      {asking && (
        <Alert testID={marker} title={`Sign out of ${name}?`} message="6 offline copies will be deleted from this phone." action="Sign out" danger onAction={close} onCancel={close} />
      )}
    </>
  );
}

/** Not in the prototype: a header with buttons, and every icon beside its name. */
export function HeaderAndIcons() {
  const [last, setLast] = useState("Nothing yet");
  return (
    <>
      <Header title="Header and icons" buttons={[
        { icon: "search", label: "Search", onPress: () => setLast("Search") },
        { icon: "notifications", label: "Notifications", onPress: () => setLast("Notifications") },
      ]} />
      <GroupedPage top={(
        <View className="flex-row flex-wrap justify-center gap-6">
          {(Object.keys(icons) as IconName[]).map(name => (
            <View key={name} className="items-center gap-1">
              <Icon name={name} />
              <Text className="text-xs text-muted-foreground">{name}</Text>
            </View>
          ))}
        </View>
      )}>
        <Group rows={[{ title: "Last button", value: last }]} />
      </GroupedPage>
    </>
  );
}
