export const coverTypes = ["generic", "document", "deck", "app", "dashboard", "report", "research", "recipe", "todo", "task", "palette", "map"] as const;
export type CoverType = typeof coverTypes[number];

/** Only editorial text and bounded data. Never the HTML, image or preview record. */
export interface Illustration {
  template: CoverType;
  headline?: string;
  summary?: string;
  facts?: string[];
  series?: number[];
  done?: number;
}
export interface CoverDetails {
  documentFormat?: "pdf" | "pptx" | "ppt" | "docx" | "doc";
  illustration?: Illustration;
}
