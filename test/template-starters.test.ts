import { capabilityDeclarationSchema } from "@reslope/contracts/capabilities";
import { describe, expect, it } from "vitest";
import { starters } from "@/lib/template-library/starters";

describe("portable template starters", () => {
  it("covers the core jobs with stable unique slugs", () => {
    const ids = starters.map(starter => starter.id);
    expect(new Set(ids).size).toBeGreaterThanOrEqual(12);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["slide-deck", "report", "crm", "erm", "erp", "project-tracker"]));
  });

  it.each(starters)("$id is a standalone, editable document", starter => {
    expect(starter.id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    expect(starter.aliases.length).toBeGreaterThanOrEqual(3);
    expect(starter.instructions).toContain("index.html");
    const html = starter.files["index.html"];
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain('name="viewport"');
    expect(html).toMatch(/sample/i);
    expect(starter.previewHtml).toContain("<h1>");
    expect(starter.previewHtml).not.toMatch(/<script|\son\w+=/i);
    expect(starter.previewHtml).toContain(html.slice(html.indexOf("<main>") + 6, html.indexOf("</main>")));
    expect(html).not.toMatch(/\b(?:src|href)\s*=|@import|\b(?:fetch|eval|XMLHttpRequest|localStorage)\b/i);
    expect(capabilityDeclarationSchema.parse(starter.capabilities ?? {})).toEqual(starter.capabilities ?? {});
  });

  it("describes a fresh owner-only Linear connection and matching data reader", () => {
    const triage = starters.find(s => s.id === "linear-triage")!;
    expect(triage.capabilities?.connectors?.linear).toMatchObject({
      type: "linear", run: "owner", requests: { backlog: { into: "live/backlog" } },
    });
    expect(triage.capabilities?.db?.rules).toContainEqual({ path: "", read: "owner", write: "owner" });
    expect(triage.files["index.html"]).toContain('doc("live/backlog")');
  });
});
