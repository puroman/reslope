import { useEffect, useState, type DragEvent as ReactDragEvent } from "react";
import { createPortal } from "react-dom";
import { UploadCloud } from "lucide-react";
import { useUi } from "../runtime";

/** Covers the page while files are dragged over it, so that they can be dropped anywhere. */
export function PageDrop({ busy, dropped }: { busy: boolean; dropped: (files: DataTransfer) => void }) {
  const { t } = useUi();
  const [dragging, setDragging] = useState(false), [over, setOver] = useState(false);
  useEffect(() => {
    // Moving between elements enters the next one before it leaves the last.
    let entered = 0;
    const listening = new AbortController();
    const on = (type: "dragenter" | "dragover" | "dragleave" | "drop", change: number) => document.addEventListener(type, event => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      if (type === "dragover" || type === "drop") event.preventDefault();
      entered = type === "drop" ? 0 : Math.max(0, entered + change);
      setDragging(entered > 0);
    }, { signal: listening.signal });
    on("dragenter", 1); on("dragover", 0); on("dragleave", -1); on("drop", 0);
    return () => listening.abort();
  }, []);
  if (!dragging) return null;
  const hover = (inside: boolean) => (event: ReactDragEvent) => { event.preventDefault(); setOver(inside && !busy); };
  return createPortal(<div className={over ? "page-drop is-drag" : "page-drop"} onDragOver={hover(true)} onDragLeave={hover(false)}
    onDrop={event => { hover(false)(event); if (!busy) dropped(event.dataTransfer); }}>
    <div className="page-drop-inner">
      <UploadCloud size={20} aria-hidden="true" /><b>{t("Drop to publish")}</b><span>{t("HTML · PDF · PPTX · DOCX · folder · ZIP / RAR / 7z / TAR / TAR.GZ / TGZ")}</span>
    </div>
  </div>, document.body);
}
