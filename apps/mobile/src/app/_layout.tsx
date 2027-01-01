import { NavigationBar } from "expo-navigation-bar";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { openBrowserAsync } from "expo-web-browser";
import { useEffect } from "react";
import { AppState, Linking, Platform, Share, useColorScheme } from "react-native";
import { closeLeft, comeBack, fetchFor, loadAccounts, openLibrary, serverRelease, signInTo, signOut, useAccounts } from "@/accounts";
import { changeFolder, findFile, loadCover, loadIcon, openArtifact, openLinked, previewAddress, readArtifacts, readDetails, readFolders, readPiles, readVersions, search, setPinned } from "@/artifacts";
import { commentServer } from "@/comments";
import { checkServer } from "@/connections";
import { keepIcons, keptCover, keptIcon } from "@/covers";
import { openCopy } from "@/copy";
import { copiesTurn, countCopies, folderOf, isOutdated, makingOf, removeCopy, stopMaking, subscribeCopies, tidyCopies, usedByCopies } from "@/copies";
import { cachePins, checkCopies, copiesFor, copyFor, isGone, keepOffline, pinnedCopies } from "@/copying";
import { DataProvider, type Data } from "@/data";
import { t } from "@/i18n";
import { hasUnread, readNotice, readNotices, readNoticeTarget } from "@/notices";
import { collectionPins, filterPins } from "@/pins";
import { DrawerHost } from "@/parts/drawer";
import { clearPictures } from "@/pictures";
import { arrange, publish } from "@/publishing";
import { enterPasscode, isUnlocked } from "@/passcodes";
import { recentsOf, rememberOpened, rememberWord } from "@/recents";
import { loadFile } from "@/one-file";
import { beginSave, dropSaves } from "@/saves";
import { reloadFeeds } from "@/screens/feed";
import { stayInBrowser } from "@/web-address";
import { FromBrowser } from "@/screens/from-browser";
import { Refused } from "@/screens/from-other-apps";
import { setAllowsHttp, setAppearance, setControlsPlace, setLayout, setOfflineLimit, useAllowsHttp, useAppearance, useControlsPlace, useLayouts, useLayoutSetting, useOfflineLimit } from "@/settings";
import { placement } from "@/native-shortcut";
import { ShortcutProvider } from "@/parts/shortcut-provider";
import { listenForActions, ShortcutWakes } from "@/shortcut-wakes";
import { createShortcut } from "@/shortcuts";
import { listenForShares, whileSending } from "@/shares";
import { typeStep, useColors } from "@/theme";
import { restart, useAppUpdate } from "@/updates";
import "../global.css";

/** A link that opens a screen puts the first screen below it, so there is a way back. */
export const unstable_settings = { anchor: "index" };

tidyCopies();
void loadAccounts().then(checkCopies);
dropSaves();
clearPictures();
listenForShares();
listenForActions();
AppState.addEventListener("change", state => {
  if (state !== "active") return;
  comeBack();
  void checkCopies();
});

const world: Omit<Data, "accounts" | "allowsHttp" | "layout" | "layouts" | "appearance" | "controlsPlace" | "offlineLimit" | "appUpdate"> = {
  restart, checkServer, signIn: signInTo, signOut, closeLeft, openLibrary, serverRelease, setAllowsHttp, setLayout, setAppearance, setControlsPlace, setOfflineLimit, readArtifacts, search, readFolders, changeFolder, readPiles, readNotices, readNoticeTarget, readNotice, hasUnread, openArtifact, openLinked, previewAddress, findFile, readVersions, readDetails, enterPasscode, isUnlocked, commentServer, beginSave, loadFile, arrange, setPinned, keptCover, loadCover, keptIcon, loadIcon, keepIcons, rememberOpened, rememberWord,
  recents: recentsOf, collectionPins, filterPins,
  isGone,
  copies: {
    pins: pinnedCopies, prepare: cachePins, subscribe: subscribeCopies, turn: copiesTurn, find: copyFor, all: copiesFor, count: countCopies, used: usedByCopies, outdated: isOutdated, open: copy => openCopy(folderOf(copy)), keep: keepOffline,
    making: makingOf, stop: stopMaking, remove: ({ account, slug, pin }) => removeCopy(account, slug, Boolean(pin)),
  },
  sendFor: ({ id }) => fetchFor(id),
  publish: (...what) => whileSending(async () => {
    const outcome = await publish(...what);
    if (outcome.kind === "published") reloadFeeds();
    return outcome;
  }),
  readAccounts: () => void loadAccounts(),
  openInBrowser: (baseUrl, page = "") => void Linking.openURL(page.startsWith("/s/") ? stayInBrowser(baseUrl + page) : baseUrl + page).catch(() => {}),
  // While one is open, an iPhone refuses another.
  openLink: address => openBrowserAsync(address).then(() => {}, () => {}),
  // Android has no field for a link. There the title is also the subject of a mail.
  share: (title, address) => void Share.share(Platform.OS === "ios" ? { message: title, url: address } : { title, message: `${title}\n${address}` }).catch(() => {}),
};

export default function Layout() {
  const phone = useColorScheme(), colors = useColors();
  const allowsHttp = useAllowsHttp(), layout = useLayoutSetting(), layouts = useLayouts(), appearance = useAppearance(), controlsPlace = useControlsPlace(), offlineLimit = useOfflineLimit(), accounts = useAccounts(), appUpdate = useAppUpdate();
  // After another text size, language or the like, Android starts this page anew and names the phone's light or dark here, not the app's.
  const base = (appearance === "system" ? phone : appearance) === "dark" ? DarkTheme : DefaultTheme, bars = base.dark ? "light" : "dark";
  // Its window is new then too. The component below only sends what has changed since the last window.
  useEffect(() => {
    if (Platform.OS === "android") for (const style of [bars === "light" ? "dark" : "light", bars] as const) NavigationBar.setStyle(style);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The system shows its start screen until there is a page.
  if (!accounts) return null;
  return (
    // The navigator draws these behind every screen, so nothing flashes in another color between two of them.
    <ThemeProvider value={{ ...base, colors: {
      primary: colors["accent-text"], background: colors.background, card: colors.background, text: colors.foreground,
      border: colors.border, notification: colors.destructive,
    } }}>
      {/* The last one that appears counts. So these come before the screens: one that opens together with the app may have its own. */}
      <StatusBar style={bars} />
      <NavigationBar style={bars} />
      <DataProvider value={{ ...world, accounts, allowsHttp, layout, layouts, appearance, controlsPlace, offlineLimit, appUpdate }}>
        <ShortcutProvider submit={(source, choice, signal) => createShortcut(placement, source, choice, signal)}>
          <DrawerHost>
            <Stack screenOptions={{
              headerShown: false,
              orientation: "portrait_up",
              headerTintColor: colors.foreground,
              headerShadowVisible: false,
              ...Platform.select({
                // StatusBar above asks the page on top for an iPhone's status bar. While a menu closes, that is the menu, and the bar would keep its color.
                ios: { headerTransparent: true, headerBackButtonDisplayMode: "minimal", scrollEdgeEffects: { top: "soft" }, statusBarStyle: base.dark ? "light" : "dark" },
                // Material's title for a small top bar. The navigator's own theme names the medium family.
                android: { headerTitleStyle: { fontSize: typeStep("sheet-title").fontSize, fontFamily: "sans-serif" } },
              }),
            }}>
              <Stack.Screen name="welcome" options={{ animation: "none" }} />
              {/* An iPhone goes back with a swipe anywhere. An artifact can have its own use for that, so here only the edge counts.
                  Only an artifact turns with the phone, unless the person has locked that. */}
              <Stack.Screen name="artifact/[slug]" options={{ fullScreenGestureEnabled: false, orientation: "default" }} />
              <Stack.Screen name="launch/[key]" options={{ fullScreenGestureEnabled: false, orientation: "default", animation: "none" }} />
              {/* There a swipe over a row marks it as read. */}
              <Stack.Screen name="notifications" options={{ fullScreenGestureEnabled: false }} />
              {/* There a swipe over a row shows what removes it. */}
              <Stack.Screen name="offline" options={{ fullScreenGestureEnabled: false }} />
              {/* On an iPhone a page that covers the others keeps the title that it opens with. */}
              <Stack.Screen name="add-server" options={{ presentation: "fullScreenModal", headerShown: true, title: t("Add server") }} />
            </Stack>
          </DrawerHost>
          <FromBrowser />
          <ShortcutWakes />
        </ShortcutProvider>
        <Refused />
      </DataProvider>
    </ThemeProvider>
  );
}
