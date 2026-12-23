import { describe, expect, it } from "vitest";
import type { EditorVersion } from "@reslope/contracts/editor";
import {
  BASE_VERSION_ENTRY_NOTICE, BASE_VERSION_GONE_NOTICE, baseVersionUsable, fmtBytes, planEditEntry, versionLabel,
} from "@reslope/contracts/editor/edit-base";

const currentEntry = "index.html";
const history: EditorVersion[] = ["winter", "autumn", "summer"].map((id, position) => ({
  id, fileCount: 1, byteSize: 320, current: position === 0, entry: currentEntry,
  createdAt: Date.UTC(2024, 11 - position * 3), source: position === 2 ? "upload" : "edit",
}));
const [latest, middle, upload] = history;
const defaults = { versions: history, currentEntry, currentVersionId: latest.id };
const current = { step: "editor", baseVersionId: latest.id, baseIsCurrent: true };
const previous = { step: "editor", baseVersionId: upload.id, baseIsCurrent: false };
const picker = { step: "picker", notice: null };

describe("Opening the editor from a version link", () => {
  it.each([
    ["missing history", { versions: [] }],
    ["only one revision", { versions: [latest] }],
    ["picker requested on a single revision", { versions: [latest], forcePicker: true }],
    ["irrelevant link on a single revision", { versions: [latest], requestedVersion: "lost" }],
    ["explicit current revision", { requestedVersion: latest.id }],
  ] as const)("opens the current file for %s", (_, options) => {
    expect(planEditEntry({ ...defaults, ...options })).toEqual(current);
  });

  it.each([upload.id, "  summer  "])("pins the original upload for %j", requestedVersion => {
    expect(planEditEntry({ ...defaults, requestedVersion })).toEqual(previous);
  });

  it.each([{}, { requestedVersion: "" }, { requestedVersion: null }, { requestedVersion: upload.id, forcePicker: true }])(
    "offers every revision without a warning for %j", options => {
      expect(planEditEntry({ ...defaults, ...options })).toEqual(picker);
    },
  );

  it.each(["foreign-revision", "pruned-revision"])("refuses %s without disclosing its ID", requestedVersion => {
    const result = planEditEntry({ ...defaults, requestedVersion });
    expect(result).toEqual({ ...picker, notice: BASE_VERSION_GONE_NOTICE });
    expect(JSON.stringify(result)).not.toContain(requestedVersion);
  });

  it("refuses a known revision whose entry is no longer served", () => {
    const changed = { ...middle, entry: "slides.html" };
    expect(baseVersionUsable(upload, currentEntry)).toBe(true);
    expect(baseVersionUsable(changed, currentEntry)).toBe(false);
    const result = planEditEntry({ ...defaults, versions: [latest, changed, upload], requestedVersion: changed.id });
    expect(result).toEqual({ ...picker, notice: BASE_VERSION_ENTRY_NOTICE });
  });
});

it("numbers revisions from the original upload and leaves unknown IDs intact", () => {
  const labels = [...history.map(item => item.id), "archived"].map(id => versionLabel(history, id));
  expect(labels).toEqual(["v3", "v2", "v1", "archived"]);
});

it.each([
  [0, "0 B"], [999, "999 B"], [1023, "1023 B"], [1024, "1 KB"], [2048, "2 KB"],
  [1024 ** 2, "1.0 MB"], [3 * 1024 ** 2, "3.0 MB"],
] as const)("formats %i bytes on a revision row", (bytes, expected) => {
  expect(fmtBytes(bytes)).toBe(expected);
});
