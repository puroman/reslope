import { Skeleton } from "../design/skeleton";
import { gridClass } from "./classes";
import { useUi } from "../runtime";

export function ResultsSkeleton({ count = 12 }: { count?: number }) {
  const { t } = useUi();
  return (
    <div className={gridClass} role="status" aria-busy="true" aria-label={t("Loading…")}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="grid content-start gap-2">
          <div className="aspect-[16/10] rounded-xl bg-muted" />
          <Skeleton width="70%" />
          <Skeleton width="40%" />
        </div>
      ))}
    </div>
  );
}
