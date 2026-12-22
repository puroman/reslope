import { useState } from "react";
import { useRevalidator } from "react-router";
import { Share2 } from "lucide-react";
import ScopeSharingDialog from "@reslope/ui/sharing/scope-dialog";
import { Button, Tooltip } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";

export function CollectionSharing({ folderId }: { folderId: string | null }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const revalidator = useRevalidator();
  const label = t(folderId !== null ? "Share folder" : "Share all sites");
  return <>
    <Tooltip label={label}>
      <Button variant="ghost" size="sm" iconOnly data-feed-action={folderId !== null ? "share-folder" : "share-all"} aria-label={label} onClick={() => setOpen(true)}>
        <Share2 aria-hidden="true" />
      </Button>
    </Tooltip>
    {open && <ScopeSharingDialog folderId={folderId} onClose={() => setOpen(false)}
      onSaved={() => { void revalidator.revalidate(); }} />}
  </>;
}
