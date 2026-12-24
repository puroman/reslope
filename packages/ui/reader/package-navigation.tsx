import { useEffect, useState, type RefObject } from "react";
import { ArrowLeft } from "lucide-react";
import { MenuItem } from "../design";
import { useUi } from "../runtime";
import { useFrameMessage } from "./frame-message";

/** Leads from a file of a package back to its list of files, as a line of the reader's menu. The page in the frame says where it is. */
export default function PackageNavigation({ directoryUrl, frameRef }: {
  directoryUrl: string;
  frameRef: RefObject<HTMLIFrameElement | null>;
}) {
  const { t, path } = useUi();
  const [insideFile, setInsideFile] = useState(false);
  useFrameMessage(frameRef, data => {
    if (data.type === "artifact:package-location" && typeof data.directory === "boolean") setInsideFile(!data.directory);
  });
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const ask = () => frame.contentWindow?.postMessage({ type: "artifact:package-location-request" }, "*");
    frame.addEventListener("load", ask);
    ask();
    return () => frame.removeEventListener("load", ask);
  }, [frameRef]);
  if (!insideFile) return null;
  return <MenuItem label={t("Back to file directory")} icon={<ArrowLeft data-package-directory size={16} />} onClick={() => {
    if (!frameRef.current) return;
    frameRef.current.src = path(directoryUrl);
    setInsideFile(false);
  }} />;
}
