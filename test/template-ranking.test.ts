import { expect, it } from "vitest";
import type { TemplateSummary } from "@reslope/contracts/templates";
import { searchInput, searchTemplates } from "@/lib/template-library";
import { starters } from "@/lib/template-library/starters";

const examples: TemplateSummary[] = starters.map(({ id, title, aliases, description }) => ({
  id, title, aliases, description, canManage: false, versionId: "v1", matches: [], kind: "single", scope: "builtin", capabilities: [],
}));
const search = (q: string, extra: TemplateSummary[] = []) =>
  searchTemplates([...examples, ...extra], searchInput.parse({ q })).templates;

it.each([
  ["Which components will we need for our next production run?", "erp"],
  ["Check factory inventory before we manufacture another batch", "erp"],
  ["Buy missing parts for an assembly", "erp"],
  ["Show the probability and severity of each hazard", "erm"],
  ["Map likelihood against impact for the board", "erm"],
  ["Compare adoption and usage trends over time", "kpi-dashboard"],
  ["Visualize customer growth by month", "kpi-dashboard"],
  ["Plot KPIs for active users", "kpi-dashboard"],
  ["I need quarterly revenue by region", "report"],
  ["Help me run a help desk for our team", "service-intake"],
  ["Prepare a quarterly business review deck for leadership", "slide-deck"],
  ["Keep track of sales leads", "crm"],
])("ranks a task described as %s", (query, id) => {
  expect(search(query)[0]?.id).toBe(id);
  expect(search(query)[0].matches.length).toBeGreaterThan(0);
});

it.each(["Translate this novel into Finnish", "What does a porpoise eat?", "Can you help me with that?"])(
  "does not return results for filler words alone in %s", query => expect(search(query)).toEqual([]),
);

it("ranks custom titles and aliases with the same rules, including names made of common words", () => {
  const entry: TemplateSummary = { ...examples[0], id: "mine", scope: "personal", title: "Customer growth by month",
    aliases: ["As Is", "リリース計画"], description: "Cohorts by activation date" };
  for (const q of ["customer growth by month", "As Is", "リリース計画", "activation cohorts"]) {
    expect(search(q, [entry])[0], q).toMatchObject({ id: "mine" });
  }
});
