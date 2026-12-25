import type { ReactNode } from "react";
import { View } from "react-native";

/** One of several pages at the same place. The others stay below, unseen, so that they are where the person left them. Without
    `collapsable` an iPhone takes a list out and puts it back each time, which moves it by the height of the header. */
export const Pane = ({ shown, children }: { shown: boolean; children: ReactNode }) =>
  <View collapsable={false} aria-hidden={!shown} pointerEvents={shown ? "auto" : "none"} className={`absolute inset-0 ${shown ? "" : "opacity-0"}`}>{children}</View>;
