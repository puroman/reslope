import type { ComponentPropsWithRef } from "react";
import type { SharePolicy } from "@reslope/contracts/shares";
import { Field, Select } from "../design";
import { useUi } from "../runtime";
import { EXPIRY_LABEL, MODE_LABEL, POLICY_SHORT, type ShareSettings } from "./share-model";

type SelectProps = Pick<ComponentPropsWithRef<"select">, "ref" | "disabled">;

export function Choice<T extends string>({ label, hint, value, options, unavailable, onChange, ...props }: SelectProps & {
  label: string; hint?: string; value: T; options: Record<T, string>; unavailable?: T; onChange: (value: T) => void;
}) {
  return <Field label={label} hint={hint}>
    <Select {...props} value={value} onChange={event => onChange(event.target.value as T)}>
      {Object.entries<string>(options).map(([option, text]) => <option key={option} value={option} disabled={option === unavailable}>{text}</option>)}
    </Select>
  </Field>;
}

export function useLinkChoices() {
  const { t } = useUi();
  const translated = <T extends string>(labels: Record<T, string>) =>
    Object.fromEntries(Object.entries<string>(labels).map(([value, label]) => [value, t(label)])) as Record<T, string>;
  return { modes: translated<ShareSettings["mode"]>(MODE_LABEL), policies: translated<SharePolicy>(POLICY_SHORT), expiries: translated<ShareSettings["expiry"]>(EXPIRY_LABEL) };
}
