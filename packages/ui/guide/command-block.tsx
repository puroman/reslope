import { useEffect, useRef, useState } from "react";
import { Pressable } from "../design/pressable";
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
  return <div className={size === "large" ? "command command-large" : "command"}>
    <code>{command}</code>
    <Pressable type="button" disabled={disabled} aria-label={copyLabel ?? t("Copy the publish prompt")} onClick={copy}>{copied ? t("Copied") : t("Copy")}</Pressable>
  </div>;
}
