import { Building2, Globe, LockKeyhole, Users } from "lucide-react";
import { useId } from "react";
import { accessAudiences, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { Field, Label, Select, SettingsRow, Switch } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { stack } from "./classes";
import SharingHelp from "./sharing-help";

const ICONS: Partial<Record<SharingPolicy["audience"], typeof Globe>> = { private: LockKeyhole, tenant: Building2, login: Users };

export function PolicySummary({ policy: { audience, comments } }: { policy: SharingPolicy }) {
  const { t } = useUi(), text = useAudienceText();
  return <>{text.label(audience)}{audience !== "private" && <> · {t(comments ? "Can comment" : "Can view")}</>}</>;
}

/** The audience and comments of a policy. An audience that can no longer be chosen is shown, but must be replaced. */
export default function PolicyFields({ value, disabled = false, includeOrganization = true, layout = "stack", onChange }: {
  value: SharingPolicy;
  disabled?: boolean;
  includeOrganization?: boolean;
  layout?: "stack" | "rows";
  onChange: (policy: SharingPolicy) => void;
}) {
  const { t } = useUi(), text = useAudienceText(), comments = `${useId()}-comments`;
  const { audience } = value, unavailable = audience === "tenant" && !includeOrganization, Icon = ICONS[audience] ?? Globe;
  const options: SharingPolicy["audience"][] = accessAudiences(includeOrganization);
  if (audience === "public") options.push(audience);
  const label = t("Who can access through this link"), commentsLabel = t("Allow comments");
  const hint = <>
    {unavailable && <>{t("Current access")}: {text.label("tenant")}. </>}
    {audience === "tenant" ? t("Access is checked against each artifact's organization.")
      : audience === "public" ? t("Anyone can open this artifact directly with the link, and also see it in Discover.") : text.hint(audience)}
  </>;
  const commentsHint = t(value.comments ? "Readers can see comments. Sign in to post." : "New comments and replies are paused. Existing discussions remain readable.");
  const select = <Select value={unavailable ? "" : audience} disabled={disabled} onChange={event => onChange({ ...value, audience: event.target.value as SharingPolicy["audience"] })}>
    {unavailable && <option value="" disabled>{t("Choose access")}</option>}
    {options.map(option => <option key={option} value={option}>{text.label(option)}</option>)}
  </Select>;
  const toggle = { checked: value.comments, disabled, onChange: (event: { target: { checked: boolean } }) => onChange({ ...value, comments: event.target.checked }) };
  if (layout === "rows") return <>
    <SettingsRow label={label} hint={hint}>{select}</SettingsRow>
    <SettingsRow label={commentsLabel} hint={commentsHint}><Switch {...toggle} /></SettingsRow>
  </>;
  return <div className={cn(stack, "gap-3")}>
    <Field label={label} hint={hint} className="[&>.ds-label]:text-base/6 [&>.ds-label]:text-foreground sm:[&>.ds-label]:text-sm/5">
      <div className="flex items-center gap-2 [&>select]:min-w-0 [&>select]:flex-1"><Icon size={16} aria-hidden="true" className="flex-none text-(--color-text-secondary)" />{select}</div>
    </Field>
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-2"><Label className="text-base/6 text-foreground sm:text-sm/5" htmlFor={comments}>{commentsLabel}</Label><SharingHelp label={commentsLabel}>{commentsHint}</SharingHelp></span>
      <Switch id={comments} {...toggle} />
    </div>
  </div>;
}
