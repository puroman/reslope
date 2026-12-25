import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";

export function PolicySummary({ policy: { audience, comments } }: { policy: SharingPolicy }) {
  const { t } = useUi(), text = useAudienceText();
  return <>{text.label(audience)}{audience !== "private" && <> · {t(comments ? "Can comment" : "Can view")}</>}</>;
}
