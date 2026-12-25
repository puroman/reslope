import { useState } from "react";
import { Text, View } from "react-native";
import { Group, GroupedPage } from "@/parts/groups";
import { Header } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { icons, type IconName } from "@/parts/icons";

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
