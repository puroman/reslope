import { cn } from "./cn";
import { useUi } from "./runtime";

const labelClass = cn("data-freshness-label inline-flex items-baseline gap-1 text-[13px]/[18px] font-medium whitespace-nowrap text-foreground sm:text-xs/4",
  "before:size-1.5 before:flex-none before:self-center before:rounded-full before:bg-current before:content-['']");

export function DataFreshness({ updatedAt, className }: { updatedAt: number | null; className: string }) {
  const { t, locale } = useUi();
  const date = updatedAt === null ? null : new Date(updatedAt);
  const time = updatedAt === null ? "" : new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }).format(updatedAt);
  return <span className={className}>
    <span className={labelClass}>{t("Live data")} <small className="text-[13px]/[18px] font-normal text-(--color-text-secondary) sm:text-xs/4">{t("Beta")}</small></span>
    {date ? <time dateTime={date.toISOString()} title={date.toISOString()} suppressHydrationWarning>
      {t("Updated {time}", { time })}
    </time> : <span>{t("The data has not changed yet")}</span>}
  </span>;
}
