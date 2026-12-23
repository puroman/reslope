import type { SharingImpact, SharingPreview } from "@reslope/contracts/sharing-policy";
import { Banner } from "../design";
import { useUi } from "../runtime";
import { PolicySummary } from "./policy-fields";

const SOURCES: Record<SharingImpact["source"], string> = {
  folder: "Following folder: {name}", all: "Following my entire collection", default: "Source: current defaults", manual: "Source: current defaults",
};

/** What a change does to each artifact, summed up first and listed on request. */
export default function ImpactPreview({ preview: { items, unchanged, excluded } }: { preview: SharingPreview }) {
  const { t } = useUi();
  const policies = [...new Map(items.map(({ after }) => [`${after.audience} ${after.comments}`, after]))];
  return <Banner title={t("{n} artifacts will follow these settings", { n: items.length })}>
    <div className="scope-impact">
      {items.length > 0 && <p className="scope-impact-access">
        {policies.slice(0, 3).map(([key, policy]) => <span key={key}><PolicySummary policy={policy} /></span>)}
        {policies.length > 3 && <span>{t("{n} more settings", { n: policies.length - 3 })}</span>}
      </p>}
      {unchanged + excluded > 0 && <p className="scope-muted">{t("{unchanged} unchanged · {excluded} excluded", { unchanged, excluded })}</p>}
      {items.length > 0 && <details>
        <summary>{t("View impact")}</summary>
        <div className="scope-impact-table"><table>
          <thead><tr><th>{t("Site")}</th><th>{t("Current access")}</th><th>{t("After this change")}</th></tr></thead>
          <tbody>{items.map(({ slug, title, tenantName, before, after, source, sourceName }) => <tr key={slug}>
            <td>{title}<small>{tenantName}</small></td>
            <td data-label={t("Current access")}><PolicySummary policy={before} /></td>
            <td data-label={t("After this change")}><PolicySummary policy={after} /><small>{t(SOURCES[source], { name: sourceName ?? "" })}</small></td>
          </tr>)}</tbody>
        </table></div>
      </details>}
    </div>
  </Banner>;
}
