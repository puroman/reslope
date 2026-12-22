import type { EditorBase, EditorVersion } from "../editor";

/** Decides which version an edit starts from. A version named in a link is used only when it fits. */
export type EditBaseInfo = EditorBase;

export type EditEntryPlan =
  | { step: "picker"; notice: string | null }
  | { step: "editor"; baseVersionId: string; baseIsCurrent: boolean };

export const BASE_VERSION_GONE_NOTICE = "The version named in the link does not belong to this site (or no longer exists). Please pick another version.";
export const BASE_VERSION_ENTRY_NOTICE = "The selected version has a different entry file from the current one; editing from it would write changes into a file that is never served. Please pick another version.";

/** Versions arrive newest first, and people count them from the oldest. */
export function versionLabel(versions: readonly EditorVersion[], id: string): string {
  const index = versions.findIndex(version => version.id === id);
  return index < 0 ? id : `v${versions.length - index}`;
}

export function fmtBytes(bytes: number): string {
  const kilobytes = bytes / 1024;
  if (kilobytes < 1) return `${bytes} B`;
  return kilobytes < 1024 ? `${Math.round(kilobytes)} KB` : `${(kilobytes / 1024).toFixed(1)} MB`;
}

export function baseVersionUsable(version: EditorVersion, currentEntry: string): boolean {
  return version.entry === currentEntry;
}

export function planEditEntry({ versions, currentVersionId, currentEntry, requestedVersion, forcePicker }: {
  versions: readonly EditorVersion[];
  currentVersionId: string;
  currentEntry: string;
  requestedVersion?: string | null;
  forcePicker?: boolean;
}): EditEntryPlan {
  const requested = forcePicker ? "" : requestedVersion?.trim();
  const base = versions.find(version => version.id === requested);
  if (base && baseVersionUsable(base, currentEntry)) {
    return { step: "editor", baseVersionId: base.id, baseIsCurrent: base.id === currentVersionId };
  }
  if (versions.length < 2) return { step: "editor", baseVersionId: currentVersionId, baseIsCurrent: true };
  return { step: "picker", notice: !requested ? null : base ? BASE_VERSION_ENTRY_NOTICE : BASE_VERSION_GONE_NOTICE };
}
