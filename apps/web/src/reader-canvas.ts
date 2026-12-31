import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ARTIFACT_CANVAS_FIELD, canvasColorFromMessage } from "@reslope/contracts/preview-canvas";
import { useFrameMessage } from "@reslope/ui/reader/frame-message";
import { MINIMAL_STATUS_COLOR, MINIMAL_STATUS_DARK, useTheme } from "@reslope/ui/theme";

/** A page says white before it has any style, and again when it knows better. In between, a dark one would flash. */
const DOUBT = 250;

/**
 * Paints the page around the artifact, and tells the artifact which theme the reader uses. Until the artifact reports its
 * colour, that of the theme stands there. What arrived `silent` is drawn by the browser: a page on white, any other file as the system wants it.
 */
export function useReaderCanvas(frameRef: RefObject<HTMLIFrameElement | null>, frameKey: string, silent?: "page" | "file") {
  const { resolved } = useTheme();
  const sendTheme = useCallback(() => frameRef.current?.contentWindow?.postMessage({ [ARTIFACT_CANVAS_FIELD]: resolved }, "*"), [frameRef, resolved]);
  useEffect(() => { sendTheme(); }, [sendTheme]);

  const [report, setReport] = useState<{ frame: string; color: string }>();
  const doubt = useRef<number>(undefined);
  useEffect(() => () => { clearTimeout(doubt.current); doubt.current = undefined; }, [frameKey]);
  useFrameMessage(frameRef, data => {
    const color = canvasColorFromMessage(data[ARTIFACT_CANVAS_FIELD]);
    if (!color) return;
    const paint = () => {
      doubt.current = undefined;
      setReport(before => before?.frame === frameKey && before.color === color ? before : { frame: frameKey, color });
    };
    if (color.match(/\d+/g)?.join() === "255,255,255") {
      doubt.current ??= window.setTimeout(paint, DOUBT);
      return;
    }
    clearTimeout(doubt.current);
    paint();
  });
  const dark = silent === "file" ? matchMedia("(prefers-color-scheme: dark)").matches : !silent && resolved === "dark";
  const color = report?.frame === frameKey ? report.color : dark ? MINIMAL_STATUS_DARK : MINIMAL_STATUS_COLOR;

  useLayoutEffect(() => {
    const root = document.documentElement.style, body = document.body.style;
    const meta = document.querySelector('meta[name="theme-color"]');
    const before = { root: root.backgroundColor, body: body.backgroundColor, meta: meta?.getAttribute("content") };
    return () => {
      delete document.documentElement.dataset.canvasColor;
      delete document.documentElement.dataset.canvasTone;
      root.removeProperty("--fs-canvas");
      root.backgroundColor = before.root;
      body.backgroundColor = before.body;
      if (before.meta) meta?.setAttribute("content", before.meta);
    };
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--fs-canvas", color);
    root.style.backgroundColor = document.body.style.backgroundColor = color;
    // The theme writes this one again when it changes.
    root.dataset.canvasColor = color;
    // The panels over the artifact go along with it.
    const [r = 255, g = 255, b = 255] = color.startsWith("#") ? [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16)) : color.match(/[\d.]+/g)?.map(Number) ?? [];
    root.dataset.canvasTone = r * .299 + g * .587 + b * .114 < 128 ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  }, [color, resolved]);
  return sendTheme;
}
