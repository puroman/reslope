import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import "./choice.css";

export function ChoiceGroup(props: Omit<RadioGroup.Props<string>, "className" | "render">) {
  return <RadioGroup {...props} className="ds-choice-group" />;
}

export function ChoiceItem({ value, title, description, disabled }: {
  value: string;
  title: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return <label className="ds-choice" data-disabled={disabled || undefined}>
    <span className="ds-choice-copy">
      <span className="ds-choice-title">{title}</span>
      {description != null && <span className="ds-choice-description">{description}</span>}
    </span>
    <Radio.Root value={value} disabled={disabled} className="ds-choice-radio">
      <Radio.Indicator className="ds-choice-dot" keepMounted />
    </Radio.Root>
  </label>;
}
