import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import { COMMENT_LOCATION_FLASH_MS } from "@reslope/contracts/discussions/contracts";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { bridgeAnchors, type BridgeOptions } from "./anchors";
import { startCommentBridge } from "./bridge";
import { bridgeGeometry } from "./geometry";
import { bridgeOverlay } from "./overlay";
import { bridgeText } from "./text";

/** An expression that starts the bridge in a preview page. Each part is self-contained because only its source is sent. */
export function commentPreviewInvocation(filePath: string, parentOrigin: string, documentMode = false, previewRoot?: string, packagePaths = false, comment = tokens.comment): string {
  const options: BridgeOptions = { comment, filePath, parentOrigin, documentMode, flashMs: COMMENT_LOCATION_FLASH_MS, previewRoot, packagePaths };
  const parts = [canonicalPreviewPath, bridgeGeometry, bridgeText, bridgeAnchors, bridgeOverlay].map(String).join(",");
  return `(${startCommentBridge.toString()})(${JSON.stringify(options).replaceAll("<", "\\u003c")},${parts})`;
}

export function commentPreviewBootstrap(...args: Parameters<typeof commentPreviewInvocation>): string {
  return `<script data-artifact-bootstrap>${commentPreviewInvocation(...args)};</script>`;
}
