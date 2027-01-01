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
  ["Fitness competition with friends and private workout logs", "activity-club"],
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

it.each([
  ["Prioritize our team’s product features", "product-roadmap"],
  ["Capture the decisions and follow ups from a planning call", "meeting-notes"],
  ["Which tasks are overdue?", "project-tracker"],
  ["Move the outstanding work from to-do to done", "project-tracker"],
  ["Write up outcomes of the meeting", "meeting-notes"],
  ["Analyze downtime and prevent a repeat", "incident-review"],
  ["How much money remains after paying suppliers?", "budget-planner"],
])("recognizes the outcome in %s", (q, id) => expect(search(q)[0]?.id).toBe(id));

it.each(["Plan a walk through the countryside", "Explain an SQL query plan", "Turn carrots into soup"])(
  "does not rank a generic verb alone for %s", q => expect(search(q)).toEqual([]),
);

it("distinguishes goods from general praise", () => {
  expect(search("Find a good recipe for vegetable soup")).toEqual([]);
  expect(search("goods")[0]?.id).toBe("erp");
});

it("distinguishes a sales follow-up from minutes of a call", () => {
  expect(search("Which deals should I follow up this week?")[0]?.id).toBe("crm");
  expect(search("Review the meeting follow-ups")[0]?.id).toBe("meeting-notes");
});
