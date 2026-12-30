import { Folder, Globe, FileText } from "lucide-react";
import type { CardSite } from "./model";

const coverClass = "artifact-cover box-border flex h-full flex-col items-start justify-between gap-2 overflow-hidden bg-muted p-4 text-(--color-text-secondary) sm:gap-4 sm:p-6";

const symbols = { single: Globe, folder: Folder, document: FileText };
export default function Cover({ site: { kind, title } }: { site: Pick<CardSite, "kind" | "title"> }) {
  const Symbol = symbols[kind];
  return <div aria-hidden="true" className={coverClass}><Symbol size={20} />
    <span className="line-clamp-2 text-[17px]/6 font-semibold wrap-anywhere max-sm:flex-none sm:line-clamp-3 sm:text-[15px]/[22px]">{title}</span></div>;
}
