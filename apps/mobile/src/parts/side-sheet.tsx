import { createContext, use, useEffect, useState } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { Panel } from "./panel";
import { Sheet, type SheetProps } from "./sheet";

const Hold = createContext<() => () => void>(() => () => {});
export const Holds = Hold.Provider;

/** Whether what belongs to a page is beside it, as there is little height on a turned phone, or in a sheet over it. That does not
    change while something holds it: a picture, a question or the system's own page over the comments would go with what is below it. */
export function useSide() {
  const { width, height } = useWindowDimensions(), wide = width > height && width >= 560;
  const [side, setSide] = useState(wide), [held, setHeld] = useState(0);
  if (!held && side !== wide) setSide(wide);
  const [hold] = useState(() => () => {
    setHeld(now => now + 1);
    // An iPhone closes no sheet while something over it is still on its way out.
    return () => { setTimeout(() => setHeld(now => now - 1), 500); };
  });
  return { side, hold };
}

/** Something lies over the comments. */
export function useHold(active: boolean) {
  const hold = use(Hold);
  useEffect(() => active ? hold() : undefined, [active, hold]);
}

/** A sheet, or a panel beside the page. They hold the same, but it is made anew when it changes from one to the other. */
export function SideSheet({ side, ...sheet }: SheetProps & { side: boolean }) {
  const { open, onClose, title, resizable } = sheet;
  return (
    <>
      {!side ? <Sheet key="sheet" {...sheet} />
        // An iPhone's sheet slides away, but holds nothing then, and has no say. Android's is a window that would keep the keyboard from the panel.
        : Platform.OS === "ios" && <Sheet key="sheet" open={false} onClose={() => {}} title={title} resizable={resizable}>{null}</Sheet>}
      {side && open && <Panel key="panel" {...sheet} onClose={onClose} />}
    </>
  );
}
