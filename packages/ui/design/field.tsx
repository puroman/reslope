import { createContext, useContext, useId, type ComponentPropsWithRef, type ReactNode } from "react";
import { cn } from "../cn";
import { smallText } from "./control-classes";

const FieldContext = createContext<{ id: string; hintId?: string } | null>(null);

export function Field({ id, label, hint, children, className, ...props }: ComponentPropsWithRef<"div"> & {
  label?: ReactNode;
  hint?: ReactNode;
}) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = hint == null ? undefined : `${controlId}-hint`;
  return <FieldContext.Provider value={{ id: controlId, hintId }}>
    <div {...props} className={cn("ds-field grid gap-1.5", className)}>
      {label != null && <Label>{label}</Label>}
      {children}
      {hint != null && <Hint id={hintId}>{hint}</Hint>}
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
