import { Icon } from "@expo/ui";

/** Every icon by its name in the app: SF Symbols on an iPhone, Material Symbols on Android. A bundle holds only its own
    system's side, because Expo removes the other from `Icon.select`. */
export const icons = {
  add: Icon.select({ ios: "plus", android: import("@expo/material-symbols/add.xml") }),
  choice: Icon.select({ ios: "chevron.up.chevron.down", android: import("@expo/material-symbols/arrow_drop_down.xml") }),
  external: Icon.select({ ios: "arrow.up.right.square", android: import("@expo/material-symbols/open_in_new.xml") }),
  notifications: Icon.select({ ios: "bell", android: import("@expo/material-symbols/notifications.xml") }),
  search: Icon.select({ ios: "magnifyingglass", android: import("@expo/material-symbols/search.xml") }),
};

export type IconName = keyof typeof icons;
