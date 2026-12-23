import { Popover as BasePopover } from "@base-ui/react/popover";
import type { ComponentPropsWithRef, ReactElement, ReactNode } from "react";
import { popupPositioner, popupVariants } from "./overlay";

export type PopoverPlacement = Pick<BasePopover.Positioner.Props, "side" | "align" | "sideOffset" | "alignOffset">;

export function NativePopover(props: Omit<ComponentPropsWithRef<"div">, "popover">) {
  return <div {...props} popover="auto" />;
}

export function Popover({ trigger, children, side = "bottom", align = "start", sideOffset = 6, alignOffset,
  label, openOnHover, ...props }: Pick<BasePopover.Root.Props, "open" | "defaultOpen" | "onOpenChange" | "modal"> &
  PopoverPlacement & { trigger: ReactElement; children: ReactNode; label: string; openOnHover?: boolean }) {
  return <BasePopover.Root {...props}>
    <BasePopover.Trigger render={trigger} openOnHover={openOnHover} />
    <BasePopover.Portal>
      <BasePopover.Positioner className={popupPositioner} side={side} align={align}
        sideOffset={sideOffset} alignOffset={alignOffset}>
        <BasePopover.Popup className={popupVariants({ content: "popover" })} aria-label={label}>{children}</BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  </BasePopover.Root>;
}
