import { Skeleton } from "../design/skeleton";
import { gridClass } from "./classes";
import { useUi } from "../runtime";

export function ResultsSkeleton({ count = 12 }: { count?: number }) {
  const { t } = useUi();
  return (
    <div className={gridClass} role="status" aria-busy="true">
      <span className="sr-only">{t("Loading…")}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="grid content-start gap-2">
          <div className="aspect-[16/10] animate-late rounded-xl bg-muted" />
          <Skeleton width="70%" />
          <Skeleton width="40%" />
        </div>
      ))}
    </div>
  );
}
