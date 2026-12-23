import { useId } from "react";
import { countText } from "@reslope/contracts/i18n";
import type { BulkSharingItem } from "@reslope/contracts/bulk-sharing";
import { useUi } from "../runtime";
import { Input } from "../design";
import Dialog from "./sharing-dialog";

type Props = {
  items: BulkSharingItem[]; listInDiscover: boolean | undefined;
  onListingChange(value: boolean): void; onClose(): void; onSubmit(): Promise<void>;
};

export default function BulkSharingConfirmation({ items, listInDiscover: choice, onListingChange, onClose, onSubmit }: Props) {
  const { t } = useUi(), control = useId(), status = control + "-status";
  const total = items.length;
  let listed = 0, planned = 0;
  for (const { policy, requestedPolicy } of items) {
    if (policy.audience === "public") listed++;
    if ((requestedPolicy ?? policy).audience === "public") planned++;
  }
  const all = planned === total, mixed = choice === undefined && planned > 0 && !all;
  const summary = choice === undefined
    ? all ? t("All selected sites are already listed in Discover.") : t("{listed} of {total} sites already listed in Discover", { listed, total })
    : countText(t, choice ? total : 0, "1 site will be listed in Discover", "{n} sites will be listed in Discover");
  return <Dialog danger alert onClose={onClose} onSubmit={onSubmit} onBack={onClose}
    confirmLabel={t(choice && !all ? "Allow access and list" : "Allow access")}
    title={countText(t, total, "Allow anyone to access this site?", "Allow anyone to access these {n} sites?")}
    description={countText(t, total, "Anyone with the link can access this site without signing in.", "Anyone with a link can access these {n} sites without signing in.")}>
    <div className="sharing-discovery">
      <label htmlFor={control} className="bulk-discover-choice"><span>{t("Also list in Discover")}</span>
        <Input type="checkbox" id={control} aria-describedby={status} checked={choice ?? all} aria-checked={mixed ? "mixed" : choice ?? all}
          ref={input => { if (input) input.indeterminate = mixed; }} onChange={({ target }) => onListingChange(target.checked)} />
      </label>
      <p aria-live="polite" id={status}>{summary}</p>
    </div>
  </Dialog>;
}
