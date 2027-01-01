import { useLayoutEffect, useRef, useState, type ComponentRef, type ReactElement } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tellApart, useData, type Accounts, type Artifact, type Folder, type Library } from "@/data";
import { sameFilter, type Filter } from "@/filters";
import { t } from "@/i18n";
import { Drawer, DrawerCarousel, useDrawer } from "@/parts/drawer";
import { Identity } from "@/parts/identity";
import { Icon } from "@/parts/icon";
import type { IconName } from "@/parts/icons";
import { coverQueue } from "@/parts/cover-queue";
import { Menu } from "@/parts/menu";
import { PinIcon } from "@/parts/pin-icon";
import { filterIcon, useFilterPins, wholeName } from "@/screens/filters";

/** A tap on the current account opens its details. Swiping to a neighbour leaves the drawer open. */
function Profiles({ library, all, looks, select, account, add, expired }: {
  library: Library; all: Library[]; looks: Accounts["looks"]; select: (id: string) => void; account: () => void; add: () => void; expired: boolean;
}) {
  const [step, measure] = useState(0), ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const current = all.findIndex(each => each.id === library.id), many = all.length > 1;
  const next = many && all[(current + 1) % all.length];
  useLayoutEffect(() => { ref.current?.scrollTo({ x: current * step, animated: false }); }, [current, step]);
  return (
    <DrawerCarousel collapsable={false} style={{ flexShrink: 0 }}>
      <View className="flex-row items-center pr-1">
        <ScrollView ref={ref} horizontal pagingEnabled scrollEnabled={many} className="flex-1"
          onLayout={({ nativeEvent }) => measure(nativeEvent.layout.width)}
          keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} decelerationRate="fast"
          onMomentumScrollEnd={({ nativeEvent: { contentOffset: { x } } }) => {
            const shown = all[Math.round(x / step)];
            if (shown && shown.id !== library.id) select(shown.id);
          }}>
          {all.map(each => {
            const selected = each.id === library.id, detail = tellApart(each, all);
            const label = selected && expired ? t("Sign in again") : each.name;
            return (
              <Pressable key={each.id} aria-hidden={!selected} accessibilityRole="button" accessibilityLabel={`${label}, ${detail}`}
                accessibilityHint={selected && expired ? undefined : t("Open account")} onPress={account} style={{ width: step }}
                className="min-h-14 flex-row items-center gap-4 py-1 pl-6 pr-2 active:opacity-60">
                <Identity library={each} look={looks?.get(each.baseUrl)} />
                <View className="flex-1 gap-0.5">
                  <Text numberOfLines={1} className="text-place font-semibold text-foreground">{label}</Text>
                  <Text numberOfLines={1} className="text-sm/4.75 text-text-secondary">{detail}</Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
        <Menu icon="accounts" label={t("Servers and accounts")} groups={[
          { items: all.map(each => ({
            id: each.id, title: each.name, subtitle: tellApart(each, all), on: each.id === library.id,
            onPress: () => { if (each.id !== library.id) select(each.id); },
          })) },
          { items: [{ title: t("Add server"), icon: "add", onPress: add }] },
        ]} />
      </View>
      {next && <Pressable accessibilityRole="button" accessibilityLabel={`${next.name}, ${tellApart(next, all)}`} accessibilityHint={t("Switch account")}
        onPress={() => select(next.id)} hitSlop={10} className="ml-4 h-6 min-w-14 flex-row items-center justify-center gap-1.5 self-center active:opacity-60">
        {all.map(each => <View key={each.id} className={`h-1 rounded-full ${each.id === library.id ? "w-2.5 bg-text-secondary" : "w-1 bg-muted-foreground/35"}`} />)}
      </Pressable>}
    </DrawerCarousel>
  );
}

function Row({ icon, label, pin, selected, unread, onPress }: { icon: IconName | ReactElement; label: string; pin?: boolean; selected?: boolean; unread?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={unread ? t("Inbox, unread") : label} aria-selected={selected} onPress={onPress}
      className={`flex-row items-center rounded-2xl px-3 py-2 active:bg-bg-active ${pin ? "min-h-12 gap-3" : "min-h-13 gap-4"}`}>
      {typeof icon === "string" ? <Icon name={icon} size={pin ? 20 : 24} color={selected || pin ? "accent-text" : "foreground"} /> : icon}
      <Text numberOfLines={pin ? 1 : 2} maxFontSizeMultiplier={2} className={`shrink font-medium text-foreground ${pin ? "text-place/5.75" : "text-place-lg"}`}>{label}</Text>
      {unread && <View className="-ml-2 size-2 rounded-full bg-accent-text" />}
    </Pressable>
  );
}

export interface SidebarProps {
  library: Library;
  expired: boolean;
  usable: boolean;
  unread: boolean;
  inCollections: boolean;
  searching: boolean;
  onAccount: () => void;
  onAddServer: () => void;
  onSettings: () => void;
  onTemplates?: () => void;
  onNotifications: () => void;
  onOffline: () => void;
  onSearch: () => void;
  onChoose: (collections: boolean) => void;
  onFolder: (folder: Folder) => void;
  /** What narrows down the list on the screen. */
  filter?: Filter;
  onFilter: (next?: Filter) => void;
  /** Opens one from the sidebar, wherever it belongs. */
  onPinned: (filter: Filter) => void;
}

export function Sidebar({ library, expired, usable, unread, inCollections, searching, onAccount, onAddServer, onSettings, onTemplates, onNotifications, onOffline, onSearch, onChoose, onFolder, filter, onPinned, pins = [], collections = [] }:
  SidebarProps & { pins?: Artifact[]; collections?: Folder[] }) {
  const drawer = useDrawer(), [queue] = useState(coverQueue);
  const { accounts: { libraries, looks }, openLibrary, openArtifact, rememberOpened } = useData();
  const { pins: filters } = useFilterPins(library), kept = !searching && filters.some(each => sameFilter(each, filter));
  const go = (action: () => void) => () => { drawer?.close(); action(); };
  return <Drawer panel={
    <Panel library={library} all={libraries} looks={looks} select={openLibrary} account={go(onAccount)} add={go(onAddServer)} expired={expired}>
      {usable && <>
        <Row icon="artifacts" label={t("All artifacts")} selected={!inCollections && !searching && !kept} onPress={go(() => onChoose(false))} />
        <Row icon="collections" label={t("Collections")} selected={inCollections && !searching && !kept} onPress={go(() => onChoose(true))} />
        {onTemplates && <Row icon="document" label={t("Templates")} onPress={go(onTemplates)} />}
        <Row icon="inbox" label={t("Inbox")} unread={unread} onPress={go(onNotifications)} />
      </>}
      <Row icon="offline" label={t("Offline")} onPress={go(onOffline)} />
      {usable && (pins.length > 0 || collections.length > 0 || filters.length > 0) && (
        <View className="mt-5">
          <Text accessibilityRole="header" className="mb-2 px-3 text-md font-semibold text-foreground">{t("Pinned")}</Text>
          {pins.map(artifact => <Row key={`a-${artifact.slug}`} icon={<PinIcon key={`${library.id} ${artifact.slug} ${artifact.icon}`} library={library} artifact={artifact} queue={queue} />} label={artifact.title} pin onPress={go(() => {
            rememberOpened(library, artifact);
            openArtifact(artifact, true);
          })} />)}
          {collections.map(folder => <Row key={`c-${folder.id}`} icon="collections" label={folder.name} pin onPress={go(() => onFolder(folder))} />)}
          {filters.map(each => <Row key={`f-${wholeName(each)}`} icon={filterIcon(each)} label={wholeName(each)} pin selected={!searching && sameFilter(each, filter)} onPress={go(() => onPinned(each))} />)}
        </View>
      )}
    </Panel>
  } footer={<Tools onSearch={usable ? go(onSearch) : undefined} onSettings={go(onSettings)} />} />;
}

function Panel({ children, ...profiles }: React.ComponentProps<typeof Profiles> & { children: React.ReactNode }) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View className="flex-1" style={{ paddingTop: top + 12 }}>
      <Profiles {...profiles} />
      <ScrollView key={profiles.library.id} contentContainerClassName="pl-3 pr-1 pt-5" contentContainerStyle={{ paddingBottom: bottom + 104 }}
        keyboardShouldPersistTaps="always" showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    </View>
  );
}

function Tools({ onSearch, onSettings }: { onSearch?: () => void; onSettings: () => void }) {
  const { bottom } = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" className="absolute inset-x-5 flex-row items-center justify-between gap-4" style={{ bottom: bottom + 12 }}>
      {onSearch && <Pressable accessibilityRole="button" accessibilityLabel={t("Search")} onPress={onSearch}
        className="min-h-12 shrink flex-row items-center gap-2.5 rounded-full bg-foreground px-5 active:opacity-60">
        <Icon name="search" size={24} color="background" />
        <Text className="shrink text-plain-base font-semibold text-background">{t("Search")}</Text>
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel={t("Settings")} onPress={onSettings} className="ml-auto size-12 items-center justify-center rounded-full bg-card active:opacity-60">
        <Icon name="settings" />
      </Pressable>
    </View>
  );
}
