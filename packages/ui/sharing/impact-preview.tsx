import type { SharingImpact, SharingPreview } from "@reslope/contracts/sharing-policy";
import { countText } from "@reslope/contracts/i18n";
import { ChevronDown } from "lucide-react";
import { Banner } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { disclosure, hint, small } from "./classes";
import { PolicySummary } from "./policy-fields";

const SOURCES: Record<SharingImpact["source"], string> = {
  folder: "Follows the collection {name}", all: "Follows your shared library", default: "Follows your defaults", manual: "Follows your defaults",
};

const cell = "border-b border-border p-2 text-start align-top";
const label = "max-sm:before:mb-1 max-sm:before:block max-sm:before:text-2xs max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]";
const note = cn(small, "mt-1 block");

/** What a change does to each artifact, summed up first and listed on request. */
export default function ImpactPreview({ preview: { items, unchanged, excluded } }: { preview: SharingPreview }) {
  const { t } = useUi();
  const policies = [...new Map(items.map(({ after }) => [`${after.audience} ${after.comments}`, after]))];
  return <Banner title={items.length ? countText(t, items.length, "{n} artifact will have this access", "{n} artifacts will have this access") : t("Access does not change")}>
    <div className="scope-impact mt-1 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 empty:hidden">
      {items.length > 0 && <p className={cn(hint, "flex flex-wrap gap-2 [&>span]:rounded-full [&>span]:bg-card [&>span]:px-2 [&>span]:py-0.5")}>
        {policies.slice(0, 3).map(([key, policy]) => <span key={key}><PolicySummary policy={policy} /></span>)}
        {policies.length > 3 && <span>{t("{n} more settings", { n: policies.length - 3 })}</span>}
      </p>}
      {unchanged + excluded > 0 && <p className={hint}>{t("{unchanged} unchanged · {excluded} excluded", { unchanged, excluded })}</p>}
      {items.length > 0 && <details>
        <summary className={disclosure}>{t("View impact")}<ChevronDown size={14} aria-hidden="true" /></summary>
        <div className="max-h-70 overflow-auto [scrollbar-gutter:stable]"><table className={cn(small, "w-full border-collapse max-sm:block")}>
          <thead className="max-sm:hidden"><tr><th className={cell}>{t("Artifact")}</th><th className={cell}>{t("Current access")}</th><th className={cell}>{t("After this change")}</th></tr></thead>
          <tbody className="max-sm:block">{items.map(({ slug, title, tenantName, before, after, source, sourceName }) => <tr key={slug} className="last:[&>td]:border-b-0 max-sm:grid max-sm:grid-cols-2">
            <td className={cn(cell, "text-foreground max-sm:col-span-full max-sm:border-b-0 max-sm:pb-0 max-sm:font-medium")}>{title}<small className={cn(note, "font-normal")}>{tenantName}</small></td>
            <td className={cn(cell, label)} data-label={t("Current access")}><PolicySummary policy={before} /></td>
            <td className={cn(cell, label)} data-label={t("After this change")}><PolicySummary policy={after} /><small className={note}>{t(SOURCES[source], { name: sourceName ?? "" })}</small></td>
          </tr>)}</tbody>
        </table></div>
      </details>}
    </div>
  </Banner>;
}
