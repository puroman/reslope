import { Popover as BasePopover } from "@base-ui/react/popover";
import type { ComponentPropsWithRef, ReactElement, ReactNode } from "react";
import { popupPositioner, popupVariants } from "./overlay";

export type PopoverPlacement = Pick<BasePopover.Positioner.Props, "side" | "align" | "sideOffset" | "alignOffset" | "positionMethod">;

export const PopoverClose = BasePopover.Close;

export function NativePopover(props: Omit<ComponentPropsWithRef<"div">, "popover">) {
  return <div {...props} popover="auto" />;
}

export function Popover({ trigger, children, side = "bottom", align = "start", sideOffset = 6, alignOffset, positionMethod,
  label, openOnHover, anchor, finalFocus, className, ...props }: Pick<BasePopover.Root.Props, "open" | "defaultOpen" | "onOpenChange" | "modal"> &
  Pick<BasePopover.Popup.Props, "finalFocus"> & PopoverPlacement & { children: ReactNode; label: string; openOnHover?: boolean; className?: string } &
  /* Without a trigger the owner opens it, beside `anchor`. */
  ({ trigger: ReactElement; anchor?: undefined } | { trigger?: undefined; anchor: BasePopover.Positioner.Props["anchor"] })) {
  /* Without a trigger there is no place on the page to go on from, so Tab stays inside. That takes a PopoverClose among the children. */
  return <BasePopover.Root modal={trigger ? undefined : "trap-focus"} {...props}>
    {trigger && <BasePopover.Trigger render={trigger} openOnHover={openOnHover} />}
    <BasePopover.Portal>
      <BasePopover.Positioner className={popupPositioner} anchor={anchor} side={side} align={align}
        sideOffset={sideOffset} alignOffset={alignOffset} positionMethod={positionMethod}>
        <BasePopover.Popup className={popupVariants({ content: "popover", className })} finalFocus={finalFocus} aria-label={label}>{children}</BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  </BasePopover.Root>;
}
