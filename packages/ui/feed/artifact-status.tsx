import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import { cn } from "../cn";
import { useUi } from "../runtime";
import type { CardSite } from "./model";

export function artifactReferenceHref(slug: string, status?: ArtifactStatus) {
  const href = `/s/${encodeURIComponent(slug)}`;
  const target = status?.recommended;
  return target?.basis === "official" && target.slug === slug ? `${href}?${new URLSearchParams({ version: target.versionId })}` : href;
}

function word({ status, officialVersionId, takenDownAt }: Pick<CardSite, "status" | "officialVersionId" | "takenDownAt">) {
  const state = status?.lifecycle.state;
  if (takenDownAt) return ["Taken down", "text-destructive"];
  if (state === "superseded") return ["Superseded", "text-(--color-text-secondary)"];
  if (state === "retired") return ["Retired", "text-(--color-text-secondary)"];
  if (status?.draft) return ["Draft", "text-warning-foreground"];
  return status?.official || (!status && officialVersionId) ? ["Official", "text-success"] : null;
}

/** The one word a card says about its artifact, when there is something to say. */
export function StatusWord({ site }: { site: Parameters<typeof word>[0] }) {
  const { t } = useUi();
  const found = word(site);
  return found && <span className={cn("lib-word flex-none font-medium", found[1])}>{t(found[0])}</span>;
}
