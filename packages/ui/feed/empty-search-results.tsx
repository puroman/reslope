import { Search } from "lucide-react";
import { Button } from "../design/button";
import { EmptyState } from "../design/empty-state";
import { useUi } from "../runtime";
import "./feed.css";

export function EmptySearchResults({ query, onClear }: { query: string; onClear: () => void }) {
  const { t } = useUi();
  return (
    <EmptyState icon={<Search />} heading="h3" title={query.trim() ? t("No site matches “{q}”", { q: query.trim() }) : t("No matching artifacts")}
      actions={<Button onClick={onClear}>{t("Clear filters")}</Button>}>
      {t("Try a different keyword or clear your active filters.")}
    </EmptyState>
  );
}
