import { Heart, RefreshCw } from "lucide-react";
import type { ReaderActionsProps } from "@reslope/ui/comments/reader-actions";
import { MenuItem } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";

/** The heart as an entry of the menu, where the bar has no room for it. */
export function LikeItem({ likes: { count, liked }, known, saving, onPress }: NonNullable<ReaderActionsProps["like"]>) {
  const { t } = useUi();
  const failed = known === "failed";
  return <MenuItem label={failed ? t("Reload likes") : liked ? t("Take the like back") : t("Like")} description={count > 0 ? t(count === 1 ? "1 like" : "{n} likes", { n: count }) : undefined}
    icon={failed ? <RefreshCw size={16} /> : <Heart size={16} fill={liked ? "currentColor" : "none"} />}
    disabled={known === "not yet"} closeOnClick={!failed} onClick={() => { if (!saving) void onPress(); }} />;
}
