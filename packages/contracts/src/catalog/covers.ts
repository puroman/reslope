export const coverTypes = ["generic", "document", "deck", "app", "dashboard", "report", "research", "recipe", "todo", "task", "palette", "map"] as const;
export type CoverType = typeof coverTypes[number];

export const artworkNames = [
  "wetland", "blossom", "reef", "astronomy", "mountain", "city",
  "sailing", "sound", "circuit", "books", "transit", "navigation",
  "writing", "team", "calendar", "code", "finance", "camera", "coffee", "abstract",
] as const;
export type ArtworkName = typeof artworkNames[number];

/** A filled, optionally rounded and rotated shape on a 240 × 120 canvas.
 * No user code, paths, URLs or image formats enter either renderer. */
export interface CoverMark {
  x: number; y: number; w: number; h: number;
  fill: string;
  radius?: number;
  angle?: number;
}

export interface Illustration {
  template: CoverType;
  headline?: string;
  summary?: string;
  useDescription?: true;
  facts?: string[];
  series?: number[];
  done?: number;
  colors?: { paper: string; accent: string };
  artwork?: ArtworkName | CoverMark[];
  edition?: number;
}
export interface CoverDetails {
  documentFormat?: "pdf" | "pptx" | "ppt" | "docx" | "doc";
  illustration?: Illustration;
}
