
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import PreviewNavigation from "../reader/preview-navigation";

import CommentWorkspace, { type AnchoredWorkspaceProps } from "./anchored-workspace";

/** The host positions the controls and discussion beside the sandboxed artifact. */
export default function SharedCommentShell({ children, header, comments }: {
  children: ReactNode;
  header: ReactNode;
  comments: Omit<AnchoredWorkspaceProps, "frameRef" | "floating">;
}) {
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => { frameRef.current = viewer.current?.querySelector("iframe") ?? null; }, []);
  return <div ref={viewer} className="fs-viewer" data-floating data-device="desktop">
    {children}
    <PreviewNavigation frameRef={frameRef} />
    <div className="reader-header">{header}<div className="reader-engagement" ref={setActionSlot} /></div>
    <CommentWorkspace {...comments} frameRef={frameRef} floating={{ reveal: () => {}, actionSlot }}
      key={JSON.stringify(comments.scope)} />
  </div>;
}
