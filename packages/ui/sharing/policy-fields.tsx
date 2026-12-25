import { accessAudiences, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { Select, SettingsRow, Switch } from "../design";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";

export function PolicySummary({ policy: { audience, comments } }: { policy: SharingPolicy }) {
  const { t } = useUi(), text = useAudienceText();
  return <>{text.label(audience)}{audience !== "private" && <> · {t(comments ? "Can comment" : "Can view")}</>}</>;
}

/** The audience and comments of a policy, as rows of a settings list. */
export default function PolicyFields({ value, disabled = false, onChange }: {
  value: SharingPolicy;
  disabled?: boolean;
  onChange: (policy: SharingPolicy) => void;
}) {
  const { t } = useUi(), text = useAudienceText(), { audience } = value;
  const options: SharingPolicy["audience"][] = accessAudiences(true);
  if (audience === "public") options.push(audience);
  const hint = audience === "tenant" ? t("Access is checked against each artifact's organization.")
    : audience === "public" ? t("Anyone can open this artifact directly with the link, and also see it in Discover.") : text.hint(audience);
  return <>
    <SettingsRow label={t("Who can access through this link")} hint={hint}>
      <Select value={audience} disabled={disabled} onChange={event => onChange({ ...value, audience: event.target.value as SharingPolicy["audience"] })}>
        {options.map(option => <option key={option} value={option}>{text.label(option)}</option>)}
      </Select>
    </SettingsRow>
    <SettingsRow label={t("Allow comments")} hint={t(value.comments ? "Readers can see comments. Sign in to post." : "New comments and replies are paused. Existing discussions remain readable.")}>
      <Switch checked={value.comments} disabled={disabled} onChange={event => onChange({ ...value, comments: event.target.checked })} />
    </SettingsRow>
  </>;
}
