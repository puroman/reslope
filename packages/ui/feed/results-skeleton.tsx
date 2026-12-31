import { Skeleton } from "../design/skeleton";
import { viewClass } from "./classes";
import type { FeedView } from "./controls";
import { useUi } from "../runtime";

export function ResultsSkeleton({ count = 12, view = "small" }: { count?: number; view?: FeedView }) {
  const { t } = useUi();
  return (
    <div className={viewClass[view]} role="status" aria-busy="true">
      <span className="sr-only">{t("Loading…")}</span>
      {Array.from({ length: count }, (_, index) => view === "table" ? <div key={index} className="my-1.5 h-13 animate-late rounded-xl bg-muted" /> : (
        <div key={index} className="grid content-start gap-2">
          <div className="aspect-[16/10] animate-late rounded-2xl bg-muted" />
          <Skeleton width="70%" />
          <Skeleton width="40%" />
        </div>
      ))}
    </div>
  );
}
