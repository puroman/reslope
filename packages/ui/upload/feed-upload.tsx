import { createContext, useContext, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "../cn";
import { Button, Tooltip } from "../design";
import { useUi } from "../runtime";
import { PageDrop } from "./page-drop";
import type { PublishActions } from "./publish-actions";
import { useUpload } from "./use-upload";

const triggerClass = cn("home-upload-trigger flex-none max-sm:w-8 max-sm:border-transparent max-sm:bg-transparent max-sm:px-0 max-sm:text-foreground max-sm:shadow-none max-sm:not-disabled:inset-shadow-none",
  "max-sm:hover:bg-accent max-sm:active:bg-accent");

const UploadContext = createContext<{ busy: boolean; browse: (destination?: "template") => void } | null>(null);

export function useFeedUpload() {
  const upload = useContext(UploadContext);
  if (!upload) throw new Error("The upload button belongs inside FeedUpload");
  return upload;
}

/** Opens the file dialog of the FeedUpload around it. A phone shows only the plus. */
export function UploadButton() {
  const { t } = useUi(), upload = useFeedUpload();
  return <Tooltip side="bottom" label={t("Upload a file. Drop a folder on the page, or zip it.")}>
    <Button data-ui-action="upload" variant="primary" size="sm" className={triggerClass} disabled={upload.busy} onClick={() => upload.browse()}>
      <Plus size={16} aria-hidden="true" /><span className="max-sm:sr-only">{t("Upload")}</span>
    </Button>
  </Tooltip>;
}

/** Publishes new pages. It stays mounted around the library, while its buttons come and go with each view.
    `closed` is for a visitor who cannot publish: nothing takes a drop. What a `guest` uploads is always private. */
export function FeedUpload({ write, published, closed, guest, account, renderJob, children }: PublishActions & { closed?: boolean; guest?: boolean; account?: string | null; renderJob: (versionId: string) => ReactNode; children: ReactNode }) {
  const { busy, browse, drop, view } = useUpload({ request: write, guest, account, published: (slug, _, asTemplate) => published(slug, asTemplate), renderJob });
  return <UploadContext value={{ busy, browse }}>
    {children}
    {!closed && <PageDrop busy={busy} dropped={files => void drop(files)} />}
    {view}
  </UploadContext>;
}
