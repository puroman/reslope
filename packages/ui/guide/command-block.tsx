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

export default function CommandBlock({ command, copyLabel }: { command: string; copyLabel: string }) {
  const { t } = useUi();
  const { copy, copied } = useCopy(command);
  return <div className="command flex min-w-0 flex-wrap items-start gap-3 rounded-[calc(var(--radius)+2px)] border border-border bg-muted py-1.5 ps-3 pe-1.5 text-start text-foreground">
    <code className={cn(code, "min-w-0 flex-1 py-1.5 whitespace-pre-wrap sm:py-[5px]")}>{command}</code>
    <Button size="sm" aria-label={copyLabel} onClick={copy}>{copied ? t("Copied") : t("Copy")}</Button>
    {copied === false && <p role="alert" className="m-0 basis-full pb-1 text-destructive">{t("Could not copy. Select the text and copy it yourself.")}</p>}
  </div>;
}
