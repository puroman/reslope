import { Folder, Globe, FileText } from "lucide-react";
import type { CardSite } from "./model";

const symbols = { single: Globe, folder: Folder, document: FileText };
export default function Cover({ site: { kind, title } }: { site: Pick<CardSite, "kind" | "title"> }) {
  const Symbol = symbols[kind];
  return <div aria-hidden="true" className={`artifact-cover cover-${kind}`}><Symbol size={20} /><span>{title}</span></div>;
}
