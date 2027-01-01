import { useState } from "react";
import { Button, Dialog } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import SharePanel from "@reslope/ui/sharing/share-panel";
import { useMoves } from "./moves";
import { onlyHere } from "./only-here";

type Props = Parameters<typeof SharePanel>[0];

/** Takes the place of `packages/ui/sharing/share-panel.tsx`. The library on this computer has nobody to share with, and its links open nowhere else. */
export default function DesktopSharePanel(props: Props) {
  return onlyHere() ? <OnlyHere {...props} /> : <SharePanel {...props} />;
}

function OnlyHere({ slug, artifactTitle: title, anchor, onClose }: Props) {
  const { t } = useUi(), move = useMoves()(slug), server = window.reslopeMoves?.[slug]?.server;
  const [open, setOpen] = useState(true);
  return <Dialog open={open} placement="top" className="[&_.ds-dialog-title]:truncate sm:w-[min(--spacing(104),100%)]" title={server ? t("Share “{title}”", { title }) : t("Only on this computer")}
    onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) onClose(); }}
    finalFocus={() => anchor.isConnected ? anchor : document.querySelector<HTMLElement>("h1[tabindex]") ?? true}
    footer={<Button variant="primary" onClick={() => { setOpen(false); move?.open(); }}>{server ? t("Share it on {server}", { server }) : t("Send to a server")}</Button>}>
    <p className="m-0 text-pretty text-(--color-text-secondary)">{server ? t("Nobody else can open this copy. It is also on {server}, and you can share it there.", { server })
      : t("Nobody else can open it here. Send it to a server to share it.")}</p>
  </Dialog>;
}
