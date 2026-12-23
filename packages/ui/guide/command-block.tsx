import { useEffect, useRef, useState } from "react";
import { code } from "../account/classes";
import { cn } from "../cn";
import { Button } from "../design/button";
import { useUi } from "../runtime";

export function useCopy(value: string) {
  const [result, setResult] = useState<{ value: string; copied: boolean }>();
  const latest = useRef(0);
  useEffect(() => {
    if (!result?.copied) return;
    const timer = window.setTimeout(() => setResult(undefined), 1600);
    return () => window.clearTimeout(timer);
  }, [result]);
  async function copy() {
    const attempt = ++latest.current;
    let copied = false;
    try { await navigator.clipboard.writeText(value); copied = true; } catch { /* Leave the text selectable. */ }
    if (attempt === latest.current) setResult({ value, copied });
  }
  return { copy, copied: result?.value === value ? result.copied : undefined };
}

type Props = { command: string; size?: "normal" | "large"; copyLabel?: string; disabled?: boolean };
export default function CommandBlock({ command, size, copyLabel, disabled }: Props) {
  const { t } = useUi();
  const { copy, copied } = useCopy(command);
  return <div className={cn("command flex min-w-0 items-start gap-3 rounded-[calc(var(--radius)+2px)] border border-border bg-muted py-1.5 ps-3 pe-1.5 text-start text-foreground", size === "large" && "p-4 sm:gap-5 sm:p-5")}>
    <code className={cn(code, "min-w-0 flex-1 py-1.5 whitespace-pre-wrap sm:py-[5px]", size === "large" && "sm:text-[13px]/4.5")}>{command}</code>
    <Button size="sm" disabled={disabled} aria-label={copyLabel ?? t("Copy the publish prompt")} onClick={copy}>{copied ? t("Copied") : t("Copy")}</Button>
  </div>;
}
