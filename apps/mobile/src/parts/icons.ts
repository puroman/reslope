import { Icon } from "@expo/ui";
import { Platform } from "react-native";

/** A symbol that an older iPhone does not have is not drawn there at all. */
const ios26 = Platform.OS === "ios" && Number.parseInt(Platform.Version, 10) >= 26;

/** Every icon by its name in the app: SF Symbols on an iPhone, Material Symbols on Android. A bundle holds only its own
    system's side, because Expo removes the other from `Icon.select`. */
export const icons = {
  add: Icon.select({ ios: "plus", android: import("@expo/material-symbols/add.xml") }),
  artifacts: Icon.select({ ios: "square.grid.2x2", android: import("@expo/material-symbols/grid_view.xml") }),
  back: Icon.select({ ios: "chevron.left", android: import("@expo/material-symbols/arrow_back.xml") }),
  browser: Icon.select({ ios: "globe", android: import("@expo/material-symbols/language.xml") }),
  check: Icon.select({ ios: "checkmark", android: import("@expo/material-symbols/check.xml") }),
  choice: Icon.select({ ios: "chevron.up.chevron.down", android: import("@expo/material-symbols/arrow_drop_down.xml") }),
  close: Icon.select({ ios: "xmark", android: import("@expo/material-symbols/close.xml") }),
  collections: Icon.select({ ios: "square.stack.3d.up", android: import("@expo/material-symbols/layers.xml") }),
  comment: Icon.select({ ios: "plus.bubble", android: import("@expo/material-symbols/add_comment.xml") }),
  comments: Icon.select({ ios: "bubble", android: import("@expo/material-symbols/chat_bubble.xml") }),
  delete: Icon.select({ ios: "trash", android: import("@expo/material-symbols/delete.xml") }),
  document: Icon.select({ ios: "doc.text", android: import("@expo/material-symbols/description.xml") }),
  edit: Icon.select({ ios: "pencil", android: import("@expo/material-symbols/edit.xml") }),
  emoji: Icon.select({ ios: "face.smiling", android: import("@expo/material-symbols/add_reaction.xml") }),
  empty: Icon.select({ ios: "shippingbox", android: import("@expo/material-symbols/package_2.xml") }),
  external: Icon.select({ ios: "arrow.up.right.square", android: import("@expo/material-symbols/open_in_new.xml") }),
  filter: Icon.select({ ios: "line.3.horizontal.decrease", android: import("@expo/material-symbols/filter_list.xml") }),
  folder: Icon.select({ ios: "folder", android: import("@expo/material-symbols/folder.xml") }),
  "folder-off": Icon.select({ ios: "folder.badge.minus", android: import("@expo/material-symbols/folder_off.xml") }),
  forward: Icon.select({ ios: "chevron.forward", android: import("@expo/material-symbols/chevron_right.xml") }),
  history: Icon.select({ ios: "clock.arrow.circlepath", android: import("@expo/material-symbols/history.xml") }),
  kept: Icon.select({ ios: "arrow.down.circle.fill", android: import("@expo/material-symbols/offline_pin.xml") }),
  key: Icon.select({ ios: "key", android: import("@expo/material-symbols/key.xml") }),
  like: Icon.select({ ios: "heart", android: import("@expo/material-symbols/favorite.xml") }),
  // Material has no filled one here.
  liked: Icon.select({ ios: "heart.fill", android: import("@expo/material-symbols/heart_check.xml") }),
  missing: Icon.select({ ios: ios26 ? "text.page.slash" : "doc.text", android: import("@expo/material-symbols/scan_delete.xml") }),
  accounts: Icon.select({ ios: "ellipsis", android: import("@expo/material-symbols/more_horiz.xml") }),
  more: Icon.select({ ios: "ellipsis", android: import("@expo/material-symbols/more_vert.xml") }),
  "no-answer": Icon.select({ ios: "icloud.slash", android: import("@expo/material-symbols/cloud_off.xml") }),
  notifications: Icon.select({ ios: "bell", android: import("@expo/material-symbols/notifications.xml") }),
  "notifications-new": Icon.select({ ios: "bell.badge", android: import("@expo/material-symbols/notifications_unread.xml") }),
  official: Icon.select({ ios: "checkmark.seal", android: import("@expo/material-symbols/verified.xml") }),
  offline: Icon.select({ ios: "arrow.down.to.line", android: import("@expo/material-symbols/download.xml") }),
  "offline-off": Icon.select({ ios: ios26 ? "arrow.down.circle.badge.xmark" : "iphone.slash", android: import("@expo/material-symbols/file_download_off.xml") }),
  open: Icon.select({ ios: "chevron.down", android: import("@expo/material-symbols/arrow_drop_down.xml") }),
  outdated: Icon.select({ ios: "arrow.up.circle", android: import("@expo/material-symbols/arrow_circle_up.xml") }),
  picture: Icon.select({ ios: "photo", android: import("@expo/material-symbols/image.xml") }),
  people: Icon.select({ ios: "person.2", android: import("@expo/material-symbols/group.xml") }),
  pin: Icon.select({ ios: "pin", android: import("@expo/material-symbols/keep.xml") }),
  "pin-off": Icon.select({ ios: "pin.slash", android: import("@expo/material-symbols/keep_off.xml") }),
  problem: Icon.select({ ios: "exclamationmark.circle", android: import("@expo/material-symbols/error.xml") }),
  read: Icon.select({ ios: "envelope.open", android: import("@expo/material-symbols/mark_email_read.xml") }),
  search: Icon.select({ ios: "magnifyingglass", android: import("@expo/material-symbols/search.xml") }),
  send: Icon.select({ ios: "arrow.up", android: import("@expo/material-symbols/arrow_upward.xml") }),
  settings: Icon.select({ ios: "gearshape", android: import("@expo/material-symbols/settings.xml") }),
  server: Icon.select({ ios: "server.rack", android: import("@expo/material-symbols/dns.xml") }),
  share: Icon.select({ ios: "square.and.arrow.up", android: import("@expo/material-symbols/share.xml") }),
  stopped: Icon.select({ ios: "arrow.triangle.2.circlepath", android: import("@expo/material-symbols/refresh.xml") }),
  locked: Icon.select({ ios: "lock", android: import("@expo/material-symbols/lock.xml") }),
  unlocked: Icon.select({ ios: "lock.open", android: import("@expo/material-symbols/lock_open.xml") }),
  warning: Icon.select({ ios: "exclamationmark.triangle", android: import("@expo/material-symbols/warning.xml") }),
};

export type IconName = keyof typeof icons;
