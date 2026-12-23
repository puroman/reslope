import { Skeleton } from "../design/skeleton";
import { useUi } from "../runtime";
import "./feed.css";

export function ResultsSkeleton({ count = 12 }: { count?: number }) {
  const { t } = useUi();
  return (
    <div className="lib-grid" role="status" aria-busy="true" aria-label={t("Loading…")}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="lib-skeleton">
          <div className="lib-skeleton-cover" />
          <Skeleton width="70%" />
          <Skeleton width="40%" />
        </div>
      ))}
    </div>
  );
}
