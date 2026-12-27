import { useCallback, useEffect, useRef, type RefObject } from "react";
import { ARTIFACT_CANVAS_FIELD, canvasColorFromMessage } from "@reslope/contracts/preview-canvas";
import { useFrameMessage } from "@reslope/ui/reader/frame-message";
import { MINIMAL_STATUS_COLOR, MINIMAL_STATUS_DARK, useTheme } from "@reslope/ui/theme";

const REPORT_TIMEOUT_MS = 1800;

/** Paints the page around the artifact in the colour the artifact reports, and tells the artifact which theme the reader uses. */
export function useReaderCanvas(frameRef: RefObject<HTMLIFrameElement | null>, frameKey: string) {
  const { resolved } = useTheme();
  const sendTheme = useCallback(() => frameRef.current?.contentWindow?.postMessage({ [ARTIFACT_CANVAS_FIELD]: resolved }, "*"), [frameRef, resolved]);
  useEffect(() => { sendTheme(); }, [sendTheme]);

  const report = useRef<(color: string) => void>(undefined);
  useFrameMessage(frameRef, data => {
    const color = canvasColorFromMessage(data[ARTIFACT_CANVAS_FIELD]);
    if (color) report.current?.(color);
  });
  useEffect(() => {
    const root = document.documentElement.style, body = document.body.style;
    const meta = document.querySelector('meta[name="theme-color"]');
    const before = { root: root.backgroundColor, body: body.backgroundColor, meta: meta?.getAttribute("content") };
    const paint = (color: string) => {
      root.setProperty("--fs-canvas", color);
      root.backgroundColor = body.backgroundColor = color;
      // The theme writes this one again when it changes.
      document.documentElement.dataset.canvasColor = color;
      meta?.setAttribute("content", color);
    };
    paint(MINIMAL_STATUS_COLOR);
    const silent = setTimeout(() => { if (matchMedia("(prefers-color-scheme: dark)").matches) paint(MINIMAL_STATUS_DARK); }, REPORT_TIMEOUT_MS);
    report.current = color => { clearTimeout(silent); paint(color); };
    return () => {
      report.current = undefined;
      clearTimeout(silent);
      delete document.documentElement.dataset.canvasColor;
      root.removeProperty("--fs-canvas");
      root.backgroundColor = before.root;
      body.backgroundColor = before.body;
      if (before.meta) meta?.setAttribute("content", before.meta);
    };
  }, [frameKey]);
  return sendTheme;
}
