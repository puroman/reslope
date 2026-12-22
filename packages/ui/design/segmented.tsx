import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { CSSProperties, ReactNode } from "react";
import "./segmented.css";

type Option = { value: string; label: string; icon?: ReactNode; iconOnly?: boolean; disabled?: boolean };

export function Segmented({ options, value, onValueChange, ...props }: Pick<RadioGroup.Props<string>,
  "aria-label" | "aria-labelledby" | "name" | "disabled" | "required"> & {
  options: readonly Option[];
  value: string;
  onValueChange: (value: string) => void;
}) {
  const index = options.findIndex(option => option.value === value);
  const style = { "--ds-segment-count": options.length, "--ds-segment-index": index } as CSSProperties;
  return <RadioGroup {...props} value={value} onValueChange={onValueChange} className="ds-segmented" style={style}>
    {index >= 0 && <span aria-hidden="true" className="ds-segmented-thumb" />}
    {options.map(option => <Radio.Root key={option.value} value={option.value} disabled={option.disabled}
      className="ds-segment" aria-label={option.label}>
      {option.icon}
      {!option.iconOnly && option.label}
    </Radio.Root>)}
  </RadioGroup>;
}
