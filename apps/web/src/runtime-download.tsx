import { useCallback, useState } from "react";
import ConfirmDialog from "@reslope/ui/confirm-dialog";
import { useUi } from "@reslope/ui/runtime";
import type { ConfirmRuntimeDownload } from "@reslope/artifact-host/calls";

type Question = { filename: string; size: number; accept: () => Promise<void>; close: () => void; decline: () => void };

/** Asks before an artifact saves a file. Until the question has closed, ending the request still means no. */
export function useRuntimeDownload() {
  const { t } = useUi();
  const [question, setQuestion] = useState<Question>();
  const confirmDownload = useCallback<ConfirmRuntimeDownload>((filename, size, signal) => new Promise(resolve => {
    if (signal.aborted) return resolve(false);
    let accepted = false;
    const settle = (answer: boolean) => {
      signal.removeEventListener("abort", decline);
      setQuestion(current => current === asked ? undefined : current);
      resolve(answer);
    };
    const decline = () => settle(false);
    const asked: Question = { filename, size, accept: async () => { accepted = true; }, close: () => settle(accepted), decline };
    signal.addEventListener("abort", decline, { once: true });
    setQuestion(asked);
  }), []);
  const downloadQuestion = question && <ConfirmDialog fromArtifact title={t("Download file?")}
    body={t("This artifact wants to save {filename} ({bytes} bytes).", { filename: question.filename, bytes: question.size })}
    confirmLabel={t("Download")} cancelPrimary onConfirm={question.accept} onClose={question.close} onDismiss={question.decline} />;
  return { confirmDownload, downloadQuestion };
}
