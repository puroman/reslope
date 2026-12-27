import { useEffect } from "react";
import { ReaderActions as InPage, type ReaderActionsProps } from "@reslope/ui/comments/reader-actions";
import { discussions, inPanel } from "./reader-panel";

export type { ReaderActionsProps };

function Told({ comments, like }: ReaderActionsProps) {
  useEffect(() => { discussions.set({ comments, like }); });
  useEffect(() => () => discussions.set(), []);
  return null;
}

/** Takes the place of `packages/ui/comments/reader-actions.tsx`. In the reader the app's panel has the button for comments, and the menu has the like. */
export const ReaderActions = (props: ReaderActionsProps) => inPanel && props.folded ? <Told {...props} /> : <InPage {...props} />;
