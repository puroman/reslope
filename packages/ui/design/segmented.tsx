import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { CSSProperties, ReactNode } from "react";

type Option = { value: string; label: string; icon?: ReactNode; iconOnly?: boolean; disabled?: boolean };

export function Segmented({ options, value, onValueChange, ...props }: Pick<RadioGroup.Props<string>,
  "aria-label" | "aria-labelledby" | "aria-describedby" | "name" | "disabled" | "required"> & {
  options: readonly Option[];
  value: string;
  onValueChange: (value: string) => void;
}) {
  const index = options.findIndex(option => option.value === value);
  const style = { "--segments": options.length, "--segment": index } as CSSProperties;
  return <RadioGroup {...props} value={value} onValueChange={onValueChange} style={style}
    className="ds-segmented relative box-border inline-grid grid-cols-[repeat(var(--segments),minmax(0,1fr))] rounded-lg border border-transparent bg-accent p-0.5">
    {index >= 0 && <span aria-hidden="true"
      className="absolute inset-y-0.5 start-[calc(--spacing(0.5)+(100%_-_--spacing(1))/var(--segments)*var(--segment))] w-[calc((100%_-_--spacing(1))/var(--segments))] rounded-md bg-card shadow-xs transition-[inset-inline-start,width] duration-(--duration-base) ease-(--ease-in-out) dark:bg-input" />}
    {options.map(option => <Radio.Root key={option.value} value={option.value} disabled={option.disabled} aria-label={option.label}
      className="ds-segment relative box-border inline-flex min-h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 font-sans text-note font-medium text-(--color-text-secondary) outline-ring hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 data-checked:text-foreground data-disabled:cursor-not-allowed data-disabled:text-(--color-text-disabled) sm:min-h-6 sm:text-xs/4 pointer-coarse:min-w-11 pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:h-11 pointer-coarse:before:-translate-y-1/2 forced-colors:data-checked:not-focus-visible:outline-1">
      {option.icon}
      {!option.iconOnly && option.label}
    </Radio.Root>)}
  </RadioGroup>;
}
