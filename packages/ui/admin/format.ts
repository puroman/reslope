import type { Locale } from "@reslope/contracts/i18n";

const units = ["B", "KB", "MB", "GB", "TB"];
export function formatBytes(bytes: number): string {
  if (!(bytes > 0 && Number.isFinite(bytes))) return "0 B";
  const unit = units.reduce((best, _, i) => bytes >= 1024 ** i ? i : best, 0);
  const amount = bytes / 1024 ** unit;
  const label = unit && amount < 10 ? amount.toFixed(1) : Math.round(amount);
  return `${label} ${units[unit]}`;
}

export function formatWhen(ts: number | null, locale: Locale): string {
  return ts ? new Intl.DateTimeFormat(`${locale}-US`, { dateStyle: "medium", timeStyle: "short" }).format(ts) : "—";
}
