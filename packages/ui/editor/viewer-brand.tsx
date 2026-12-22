import { useUi } from "../runtime";
import { ArrowLeft } from "lucide-react";
import { Tile } from "../design";

export default function ViewerBrand() {
  const { siteName } = useUi();
  return (
    <>
      <ArrowLeft size={16} aria-hidden="true" />
      <span className="viewer-brand-logo"><Tile label={siteName} /></span>
    </>
  );
}
