import { cn } from "./cn";
import { relTime } from "./rel-time";
import { Chip } from "./design/chip";
import { Tooltip } from "./design/tooltip";
import { useUi } from "./runtime";

const labelClass = cn("data-freshness-label inline-flex items-baseline gap-1 text-[13px]/[18px] font-medium whitespace-nowrap text-foreground sm:text-xs/4",
  "before:size-1.5 before:flex-none before:self-center before:rounded-full before:bg-current before:content-['']");

export function DataFreshness({ updatedAt, className, card = false }: {
  updatedAt: number | null; className: string; card?: boolean;
}) {
  const { t, locale } = useUi();
  const date = updatedAt === null ? null : new Date(updatedAt);
  const time = updatedAt === null ? "" : card ? relTime(updatedAt, t, locale)
    : new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }).format(updatedAt);
  if (card) {
    const detail = date ? t("Data updated · {time}", { time }) : t("No data changes yet");
    const label = `${t("Live data")} · ${t("Beta")} · ${detail}`;
    return <Tooltip label={label}>
      <Chip className={className} tabIndex={0} role="img" aria-label={label} suppressHydrationWarning>
        <span aria-hidden="true" className="inline-flex items-center gap-1 before:size-1.5 before:flex-none before:rounded-full before:bg-current">{t("Live")}</span>
      </Chip>
    </Tooltip>;
  }
  return <span className={className}>
    <span className={labelClass}>{t("Live data")} <small className="text-[13px]/[18px] font-normal text-(--color-text-secondary) sm:text-xs/4">{t("Beta")}</small></span>
    {date ? <time dateTime={date.toISOString()} title={date.toISOString()} suppressHydrationWarning>
      {t("Updated {time}", { time })}
    </time> : <span>{t("No data changes yet")}</span>}
  </span>;
}
