import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useUi } from "../runtime";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { Field } from "./field";
import { Input } from "./input";

export type ConfirmOptions = {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};
export type PromptOptions = ConfirmOptions & { label: string; defaultValue?: string; required?: boolean; maxLength?: number;
  /** Another choice below the field. It keeps its own state and tells the caller. */
  choice?: ReactNode };

type Request = {
  options: ConfirmOptions;
  prompt?: PromptOptions;
  resolve: (value: string | null) => void;
  returnFocus: HTMLElement | null;
};
type ConfirmActions = {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
};
const ConfirmContext = createContext<ConfirmActions | null>(null);

export function useConfirm() {
  const actions = useContext(ConfirmContext);
  if (!actions) throw new Error("useConfirm requires ConfirmProvider");
  return actions;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Request>();
  const [open, setOpen] = useState(false);
  const queue = useRef<Request[]>([]);
  const result = useRef<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    const pending = queue.current;
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const request of pending.splice(0)) request.resolve(null);
    };
  }, []);

  const actions = useMemo<ConfirmActions>(() => {
    function request(options: ConfirmOptions, prompt?: PromptOptions) {
      if (!mounted.current || typeof document === "undefined") return Promise.resolve(null);
      const focused = document.activeElement;
      return new Promise<string | null>(resolve => {
        const entry = { options, prompt, resolve, returnFocus: focused instanceof HTMLElement ? focused : null };
        queue.current.push(entry);
        if (queue.current.length === 1) {
          setActive(entry);
          setOpen(true);
        }
      });
    }
    return {
      confirm: async options => (await request(options)) !== null,
      prompt: options => request(options, options),
    };
  }, []);

  return <ConfirmContext.Provider value={actions}>
    {children}
    {active && <Confirmation request={active} open={open} onRespond={value => {
      result.current = value;
      setOpen(false);
    }} onClosed={() => {
      const completed = queue.current.shift();
      completed?.resolve(result.current);
      result.current = null;
      setActive(queue.current[0]);
      setOpen(queue.current.length > 0);
    }} />}
  </ConfirmContext.Provider>;
}

function Confirmation({ request, open, onRespond, onClosed }: {
  request: Request;
  open: boolean;
  onRespond: (value: string | null) => void;
  onClosed: () => void;
}) {
  const { t } = useUi();
  const { options, prompt } = request;
  const cancel = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const inputFormId = useId();
  return <Dialog alert={!prompt} open={open} disablePointerDismissal
    title={options.title} description={options.description} initialFocus={prompt ? input : cancel}
    finalFocus={() => request.returnFocus?.isConnected ? request.returnFocus : true}
    onOpenChange={next => { if (!next) onRespond(null); }}
    onOpenChangeComplete={next => { if (!next) onClosed(); }}
    footer={<>
      <Button ref={cancel} onClick={() => onRespond(null)}>{options.cancelLabel ?? t("Cancel")}</Button>
      <Button type={prompt ? "submit" : "button"} form={prompt ? inputFormId : undefined}
        variant={options.danger ? "danger" : "primary"} onClick={prompt ? undefined : () => onRespond("")}>
        {options.confirmLabel ?? t("Confirm")}
      </Button>
    </>}>
    {prompt && <form id={inputFormId} className="grid gap-4" onSubmit={event => {
      event.preventDefault();
      onRespond(input.current?.value ?? "");
    }}>
      <Field label={prompt.label}><Input ref={input} defaultValue={prompt.defaultValue} required={prompt.required} maxLength={prompt.maxLength} /></Field>
      {prompt.choice}
    </form>}
  </Dialog>;
}
