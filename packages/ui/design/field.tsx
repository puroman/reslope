import { createContext, useContext, useId, type ComponentPropsWithRef, type ReactNode } from "react";
import { cn } from "../cn";
import { smallText } from "./control-classes";

const FieldContext = createContext<{ id: string; hintId?: string } | null>(null);

export function Field({ id, label, hint, layout, children, className, ...props }: ComponentPropsWithRef<"div"> & {
  label?: ReactNode;
  hint?: ReactNode;
  layout?: "row";
}) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = hint == null ? undefined : `${controlId}-hint`;
  const row = layout === "row";
  return <FieldContext.Provider value={{ id: controlId, hintId }}>
    <div {...props} data-layout={layout} className={cn("ds-field grid gap-1.5",
      row && "items-start gap-x-6 max-sm:gap-y-3 sm:grid-cols-[minmax(0,1fr)_var(--ds-field-side,18rem)]", className)}>
      {row ? <>
        {/* The copy starts on the control's center line: half the label's 20px line and 6px make half of a 32px control. */}
        <div className="ds-field-copy grid max-w-lg min-w-0 gap-0.5 sm:pt-1.5">
          {label != null && <Label className="text-base/6 text-foreground sm:text-sm/5">{label}</Label>}
          {hint != null && <Hint id={hintId}>{hint}</Hint>}
        </div>
        <div className="ds-field-side grid min-w-0 gap-1.5">{children}</div>
      </> : <>
        {label != null && <Label>{label}</Label>}
        {children}
        {hint != null && <Hint id={hintId}>{hint}</Hint>}
      </>}
    </div>
  </FieldContext.Provider>;
}

export function Label({ htmlFor, className, ...props }: ComponentPropsWithRef<"label">) {
  const field = useContext(FieldContext);
  return <label {...props} htmlFor={htmlFor ?? field?.id}
    className={cn("ds-label", smallText, "font-medium text-(--color-text-secondary)", className)} />;
}

export function Hint({ className, ...props }: ComponentPropsWithRef<"span">) {
  return <span {...props} className={cn("ds-hint", smallText, "font-normal text-muted-foreground", className)} />;
}

export function useFieldControl(id?: string, describedBy?: string) {
  const field = useContext(FieldContext);
  return {
    id: field?.id ?? id,
    "aria-describedby": [field?.hintId, describedBy].filter(Boolean).join(" ") || undefined,
  };
}
