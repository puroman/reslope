import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import type { TextPatch } from "@reslope/contracts/editor/text-writeback";
import { DEFAULT_LOCALE, translatorFor, type Translator } from "@reslope/contracts/i18n";

/** What the editor screen decides and says, apart from drawing it. */
const english = translatorFor(DEFAULT_LOCALE);

export const FRAME_BLOCKED_MESSAGE =
  "This page blocked the editing script (usually because the artifact ships its own Content-Security-Policy, or its script rewrote the whole document), so visual editing cannot be used. Please use Edit source instead.";
export const VERSION_DRIFT_MESSAGE = "This site was updated elsewhere. Refresh the page before editing";

export function editFrameUrl(slug: string, baseVersionId?: string | null, readerBinding?: string): string {
  const query = new URLSearchParams({
    ...(baseVersionId && { version: baseVersionId }),
    ...(readerBinding && { [dataRuntimeProtocol.readerBindingParam]: readerBinding }),
  }).toString();
  return `/api/v1/artifacts/${slug}/edit-frame${query && "?" + query}`;
}

/** The page and the source must come from one version, or text would land in the wrong place. */
export const checkServedVersion = (served: string | null, expected: string) => !served || served === expected;

export interface FileWrite {
  slug: string;
  token: string | null;
  /** The version that must still be the latest one. */
  expected: string;
  /** The version the files come from, when that is not the latest. */
  baseVersionId?: string;
  path?: string;
  content: string;
  method?: "visual";
}

/** Saves one file as a new version and returns its id. */
export async function writeFile(request: typeof fetch, { slug, token, expected, ...body }: FileWrite, t: Translator = english): Promise<string | null> {
  const response = await request(`/api/v1/artifacts/${slug}/edit?expected_version=${encodeURIComponent(expected)}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token && { "x-edit-token": token }) },
    body: JSON.stringify(body),
  });
  const answer = await response.json().catch(() => null) as { versionId?: unknown; error?: string } | null;
  if (response.status === 409) throw new Error(t("This report has changed. Your edits are still here; copy them before refreshing to review the latest version."));
  if (!response.ok) throw new Error(answer?.error || t("Save failed ({status})", { status: response.status }));
  return typeof answer?.versionId === "string" ? answer.versionId : null;
}

/** Why a double-clicked text cannot be edited, and what to do instead. */
export function unmappableNotice(reason?: unknown, t: Translator = english): string {
  switch (reason) {
    case "copy":
      return t("This text is a copy made by the page script (typical of thumbnails and preview panes); changing it would not touch the source. Edit the one in the main content instead — that one can be double-clicked and edited directly.");
    case "replaced":
      return t("The original of this text has been replaced on the page by its script; only a copy remains, so the change cannot be written back safely. Please use Edit source to change it.");
    case "structure":
      return t("The runtime structure of the element holding this text does not match the source (the page script inserted nodes), so the change cannot be written back safely. Please use Edit source to change it.");
    default:
      return t("This text cannot currently be mapped back to the source. You can change it with Edit source.");
  }
}

/** Says what a save left behind. Those texts stay unsaved in the page, so nothing is lost silently. */
export function writebackNotice(applied: readonly TextPatch[], skipped: readonly TextPatch[], t: Translator = english): string | null {
  if (!skipped.length) return null;
  const count = applied.filter(patch => patch.text !== (patch.saved ?? patch.before)).length;
  return t("Changes saved: {count}. Not written back: {missed} (the text in the source no longer matches); they remain marked as unsaved. Please use Edit source to change them.", { count, missed: skipped.length });
}

export type FrameStats = Record<"editable" | "script" | "structure" | "copied", number>;

/** The counts come from inside the page, so only whole numbers from zero up are believed. */
export function readFrameStats(raw: Partial<Record<keyof FrameStats, unknown>>): FrameStats {
  const count = (value: unknown) => typeof value === "number" && value > 0 && Number.isFinite(value) ? Math.floor(value) : 0;
  return { editable: count(raw.editable), script: count(raw.script), structure: count(raw.structure), copied: count(raw.copied) };
}

/** How much of the page can be edited. `blocked` means none of it, so only the source is left. */
export function statsCopy({ editable, script, structure, copied }: FrameStats, t: Translator = english): { line: string; blocked: boolean } {
  const reasons = [
    script && t("{count} passages generated by the page script", { count: script }),
    structure && t("{count} passages whose structure does not match the source", { count: structure }),
    copied && t("{count} passages left only as copies made by a script", { count: copied }),
  ].filter(Boolean).join(t(", "));
  if (editable) {
    return { blocked: false, line: reasons
      ? t("{count} passages on this page can be edited; another {reasons} need Edit source.", { count: editable, reasons })
      : t("All {count} passages on this page can be edited directly.", { count: editable }) };
  }
  return { blocked: true, line: reasons
    ? t("This page has no text that can be edited by double-clicking ({reasons}); visual editing cannot reach any passage in the source. Please use Edit source.", { reasons })
    : t("No editable text was found on this page. Please use Edit source.") };
}

const INDENT = "  "; // as wide as the text area shows a tab

/** What Tab and Shift+Tab do to the source: indent at the caret, or shift every selected line. */
export function indentSource(value: string, start: number, end: number, outdent: boolean): { value: string; start: number; end: number } {
  if (!outdent && !value.slice(start, end).includes("\n")) {
    const caret = start + INDENT.length;
    return { value: value.slice(0, start) + INDENT + value.slice(end), start: caret, end: caret };
  }
  const from = value.lastIndexOf("\n", start - 1) + 1, lines = value.slice(from, end);
  const shifted = outdent ? lines.replace(/^(?: {1,2}|\t)/gm, "") : lines.replace(/^/gm, INDENT);
  const firstLine = (text: string) => text.split("\n", 1)[0].length;
  return {
    value: value.slice(0, from) + shifted + value.slice(end),
    start: start === from ? from : Math.max(from, start + firstLine(shifted) - firstLine(lines)),
    end: end + shifted.length - lines.length,
  };
}
