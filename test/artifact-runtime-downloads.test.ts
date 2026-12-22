import { expect, it } from "vitest";
import { downloadLimits, validateDownload } from "@reslope/contracts/artifact-data-runtime";
import { declaresDownloads } from "@reslope/contracts/capabilities";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";

const check = (input: unknown) => validateDownload(input, downloadLimits, canonicalPreviewPath);

it("recognizes the two download declarations without changing inert configurations", () => {
  for (const downloads of [true, {}]) expect(declaresDownloads({ downloads })).toBe(true);
  for (const downloads of [false, null, [], "true"]) expect(declaresDownloads({ downloads })).toBe(false);
  expect(declaresDownloads({})).toBe(false);
});

it("checks the final extension, basename and size before requesting confirmation", async () => {
  for (const extension of downloadLimits.extensions) {
    expect(check({ filename: `Report.${extension.toUpperCase()}`, data: "" })).toMatchObject({ filename: expect.any(String) });
  }
  for (const filename of ["a.exe", "a.txt.exe", "exe"]) {
    expect(check({ filename, data: "" })).toBe("rejected_extension");
  }
  for (const filename of ["", "a/b.csv", "a\\b.csv", "C:note.csv", "./note.csv", ".csv", "CON.txt",
    "note.txt\n", "note\u202Etxt.csv", "note.txt ", "é".repeat(126) + ".csv"]) {
    expect(check({ filename, data: "" })).toBe("bad_request");
  }
  expect(check({ filename: "report.txt", data: new ArrayBuffer(downloadLimits.maxBytes) })).toMatchObject({
    data: { size: downloadLimits.maxBytes },
  });
  for (const data of [new Blob([new ArrayBuffer(downloadLimits.maxBytes + 1)]), "é".repeat(downloadLimits.maxBytes / 2 + 1)]) {
    expect(check({ filename: "report.txt", data })).toBe("bad_request");
  }
  expect(check({ filename: "report.txt", data: { not: "bytes" } })).toBe("bad_request");
  expect(check({ filename: "report.txt", data: "text", exportToken: "unknown" })).toBe("request_unknown");
  expect(check({ filename: "report.txt", data: "text", slug: "other" })).toBe("bad_request");

  const bytes = Uint8Array.of(8, 0, 255, 9);
  const result = check({ filename: "Report.PNG", data: new DataView(bytes.buffer, 1, 2) });
  expect(result).toMatchObject({ filename: "Report.PNG", data: { size: 2 } });
  if (typeof result === "string") throw new Error(result);
  expect(new Uint8Array(await result.data.arrayBuffer())).toEqual(Uint8Array.of(0, 255));
});
