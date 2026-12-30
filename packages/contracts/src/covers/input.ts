import { z } from "zod";
import { coverTypes } from "../catalog/covers";

/** Shared by publication, preview editing and clients reading an unfamiliar server. */
export const illustrationSchema = z.strictObject({
  template: z.enum(coverTypes).describe("Illustrated cover for this version. Use only facts this audience may see."),
  headline: z.string().trim().min(1).max(90).optional().describe("Short title. Defaults to the artifact title."),
  summary: z.string().trim().min(1).max(220).optional().describe("Short footer, e.g. measure and period."),
  facts: z.array(z.string().trim().min(1).max(48)).min(1).max(4).optional().describe("Ordered names for app or todo, ingredients for recipe, one key figure for report or one short label for task or deck."),
  series: z.array(z.number().min(0).max(1e12)).min(2).max(48).optional().describe("Dashboard only. Values in order, same unit, zero baseline."),
  done: z.number().int().min(0).max(4).optional().describe("To-do list only. Number of leading facts already complete."),
}).superRefine(({ template, series, done, facts }, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (series && template !== "dashboard") issue("Only dashboards take a series");
  if (done !== undefined && (template !== "todo" || !facts || done > facts.length)) issue("done needs a to-do list and cannot exceed its length");
  if (facts && !["todo", "app", "recipe", "task", "deck", "report"].includes(template)) issue("This template does not take facts");
  if (facts && ["task", "deck", "report"].includes(template) && facts.length > 1) issue("This template takes only one fact");
});
