import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { focusRing, smallText } from "./control-classes";

export function ChoiceGroup(props: Omit<RadioGroup.Props<string>, "className" | "render">) {
  return <RadioGroup {...props} className="ds-choice-group overflow-hidden rounded-xl border border-border bg-card shadow-xs" />;
}

export function ChoiceItem({ value, title, description, disabled }: {
  value: string;
  title: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return <label data-disabled={disabled || undefined}
    className="ds-choice box-border flex min-h-14 cursor-pointer items-center gap-4 border-border px-4 py-3 not-first:border-t hover:bg-accent data-disabled:cursor-not-allowed data-disabled:opacity-64">
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="ds-choice-title font-sans text-base/6 font-medium sm:text-sm/5">{title}</span>
      {description != null && <span className={cn(smallText, "text-muted-foreground")}>{description}</span>}
    </span>
    <Radio.Root value={value} disabled={disabled} className={cn(focusRing,
      "box-border inline-grid size-4.5 flex-none cursor-[inherit] place-items-center rounded-full border border-(--color-border-strong) bg-card p-0 inset-shadow-[0_1px_--theme(--color-black/4%)] data-checked:border-primary data-checked:bg-primary sm:size-4 dark:inset-shadow-[0_1px_--theme(--color-white/6%)]")}>
      <Radio.Indicator className="size-1.5 rounded-full bg-primary-foreground data-unchecked:invisible" keepMounted />
    </Radio.Root>
  </label>;
}
