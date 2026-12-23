import { Button } from "../design/button";
import { Count } from "../design/count";
import { useUi } from "../runtime";

export function Pager({ page, pages, pending = false, onPage }: { page: number; pages: number; pending?: boolean; onPage: (page: number) => void }) {
  const { t } = useUi();
  return (
    <nav className="lib-pager flex items-center justify-center gap-3 px-6 pt-4 pb-8" aria-label={t("Pagination")}>
      <Button variant="ghost" size="sm" disabled={page === 0 || pending} onClick={() => onPage(Math.max(0, page - 1))}>{t("Previous")}</Button>
      <Count aria-current="page">{t("Page {page} of {pages}", { page: page + 1, pages })}</Count>
      <Button variant="ghost" size="sm" disabled={page + 1 >= pages || pending} onClick={() => onPage(Math.min(pages - 1, page + 1))}>{t("Next")}</Button>
    </nav>
  );
}
