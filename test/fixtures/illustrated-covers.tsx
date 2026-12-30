import { Card } from "../../packages/ui/design/card";
import type { CardSite } from "../../packages/ui/feed/model";
import Cover from "../../packages/ui/feed/cover";

/** Synthetic feed entries for the same drawing component used by web and desktop. */
const samples: Array<Pick<CardSite, "title" | "kind" | "documentFormat" | "tags" | "illustration">> = [
  { title: "Loose ends", kind: "single" },
  { title: "Handbook", kind: "document", documentFormat: "docx" },
  { title: "Launch plan", kind: "document", documentFormat: "pptx" },
  { title: "Roster", kind: "single", illustration: { template: "app", summary: "Shift planner", facts: ["Iris", "Maya", "Jules"] } },
  { title: "Queue · East", kind: "single", illustration: { template: "dashboard", summary: "Tickets by weekday", series: [4, 6, 2, 9, 5, 4, 2] } },
  { title: "Queue · West", kind: "single", illustration: { template: "dashboard", summary: "Tickets by hour", series: [1, 1, 2, 2, 3, 5, 5, 5, 4, 8, 10, 11, 12, 15, 13, 12, 12, 11, 7, 6, 3, 2, 1, 1] } },
  { title: "Citrus tart", kind: "single", illustration: { template: "recipe", facts: ["Lemon", "Butter", "Sugar"] } },
  { title: "Field notes", kind: "document", tags: ["type:research-paper"] },
  { title: "Weekend", kind: "single", illustration: { template: "todo", summary: "Packing list", facts: ["Tent", "Compass", "Rain shell"], done: 1 } },
  { title: "Book a studio", kind: "single", illustration: { template: "task", summary: "Friday", facts: ["10 am"] } },
  { title: "Retention", kind: "single", illustration: { template: "report", summary: "Quarterly report", facts: ["84%"] } },
  { title: "Pigments", kind: "single", tags: ["type:palette"] },
  { title: "Routes", kind: "folder", tags: ["type:map"] },
  { title: "A long guide to wayfinding in the coastal wetlands of the Atlantic", kind: "document" },
];

export function IllustratedCovers({ layout }: { layout?: "grid" | "list" } = {}) {
  return <>{samples.map((sample, i) => {
    const cover = <Cover key={i} site={{ ...sample, slug: "example-" + i, updatedAt: 1 }} />;
    return layout ? <Card key={i} layout={layout} title={sample.title} cover={cover} /> : cover;
  })}</>;
}
