import { z } from "zod";
import { artworkNames, coverTypes } from "../catalog/covers";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const mark = z.strictObject({
  x: z.int().min(0).max(239), y: z.int().min(0).max(119),
  w: z.int().min(1).max(240), h: z.int().min(1).max(120),
  fill: z.union([hex, z.enum(["paper", "ink", "accent", "second"])]),
  radius: z.int().min(0).max(60).optional(),
  angle: z.int().min(-180).max(180).optional(),
});

/** Shared by publication, preview editing and clients reading an unfamiliar server. */
export const illustrationSchema = z.strictObject({
  template: z.enum(coverTypes).describe("Illustrated cover for this version. Use only facts this audience may see."),
  headline: z.string().trim().min(1).max(90).optional().describe("Short title. Defaults to the artifact title."),
  summary: z.string().trim().min(1).max(220).optional().describe("Short footer, e.g. measure and period."),
  useDescription: z.literal(true).optional().describe("Use the reader's current artifact description as the footer instead of storing a summary."),
  facts: z.array(z.string().trim().min(1).max(48)).min(1).max(4).optional().describe("Ordered names for app or todo, ingredients for recipe, one key figure for report or one short label for task or deck."),
  series: z.array(z.number().min(0).max(1e12)).min(2).max(48).optional().describe("Dashboard only. Values in order, same unit, zero baseline."),
  done: z.number().int().min(0).max(4).optional().describe("To-do list only. Number of leading facts already complete."),
  colors: z.strictObject({ paper: hex, accent: hex }).optional().describe("Two #RRGGBB colors. Lettering adapts to the paper."),
  artwork: z.union([z.enum(artworkNames), z.array(mark).min(1).max(40)]).optional()
    .describe("A subject or an original illustration of 1–40 filled shapes on 240 × 120. Omit for a data graphic."),
  edition: z.int().min(0).max(65535).optional().describe("Pin a composition and its automatic colors. Otherwise each artifact gets its own."),
}).superRefine(({ template, series, done, facts, artwork, summary, useDescription }, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (useDescription && summary) issue("Choose a fixed summary or the current description");
  if (artwork && (series || (facts && template !== "recipe"))) issue("Choose artwork or a data graphic. Recipe ingredients can accompany either");
  if (Array.isArray(artwork) && artwork.some(({ x, y, w, h }) => x + w > 240 || y + h > 120)) issue("Keep shapes inside 240 × 120 before rotation");
  if (series && template !== "dashboard") issue("Only dashboards take a series");
  if (done !== undefined && (template !== "todo" || !facts || done > facts.length)) issue("done needs a to-do list and cannot exceed its length");
  if (facts && !["todo", "app", "recipe", "task", "deck", "report"].includes(template)) issue("This template does not take facts");
  if (facts && ["task", "deck", "report"].includes(template) && facts.length > 1) issue("This template takes only one fact");
});
