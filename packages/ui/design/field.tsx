import { createContext, useContext, useId, type ComponentPropsWithRef, type ReactNode } from "react";
import "./field.css";

const FieldContext = createContext<{ id: string; hintId?: string } | null>(null);

export function Field({ id, label, hint, layout, children, className, ...props }: ComponentPropsWithRef<"div"> & {
  label?: ReactNode;
  hint?: ReactNode;
  layout?: "row";
}) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = hint == null ? undefined : `${controlId}-hint`;
  return <FieldContext.Provider value={{ id: controlId, hintId }}>
    <div {...props} data-layout={layout} className={className ? `ds-field ${className}` : "ds-field"}>
      {layout === "row" ? <>
        <div className="ds-field-copy">
          {label != null && <Label>{label}</Label>}
          {hint != null && <Hint id={hintId}>{hint}</Hint>}
        </div>
        <div className="ds-field-side">{children}</div>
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
    className={className ? `ds-label ${className}` : "ds-label"} />;
}

export function Hint({ className, ...props }: ComponentPropsWithRef<"span">) {
  return <span {...props} className={className ? `ds-hint ${className}` : "ds-hint"} />;
}

export function useFieldControl(id?: string, describedBy?: string) {
  const field = useContext(FieldContext);
  return {
    id: field?.id ?? id,
    "aria-describedby": [field?.hintId, describedBy].filter(Boolean).join(" ") || undefined,
  };
}
