import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "../../packages/ui/comments/comment-workspace.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { CommentBody } from "@reslope/ui/comments/comment-body";
import { CommentResult } from "@reslope/ui/comments/comment-result";
import CommentSignIn from "@reslope/ui/comments/comment-sign-in";
import { CommentToast, CommentToastProvider, useCommentToast } from "@reslope/ui/comments/comment-toast";
import FollowDiscussion from "@reslope/ui/comments/follow-discussion";
import { UiProvider } from "@reslope/ui/runtime";

const endpoint = "/api/sites/demo/comments";
const linked = new URLSearchParams(window.location.search).has("linked");
const detail = {
  thread: { id: "t1", revision: 7, ...linked && { resultVersionId: "v3", resultVersionNumber: 3, resultAssociation: { userId: "u-ada", at: 1, actorKind: "agent" } } },
  permissions: { canAssociateResult: true },
} as unknown as CommentThreadDetail;

/** The parts of a discussion that keep a state of their own. */
function Details() {
  const { setNotice, showSuccess } = useCommentToast();
  const [thread, select] = useState("t1");
  const [problems, setProblems] = useState(0);
  return <main className="comment-workspace">
    <p className="comment-body"><CommentBody format="lightweight" query="report"
      body="@Ada, the report is at https://example.test/report (draft). Run `make report`."
      mentions={[{ userId: "u-ada", label: "Ada", start: 0, end: 4 }]} /></p>
    {location.search === "?switch" && <button id="switch" onClick={() => select(thread === "t1" ? "t2" : "t1")}>Switch thread</button>}
    <FollowDiscussion key={thread} endpoint={`${endpoint}/${thread}`} shareToken="share" />
    <CommentResult detail={detail} endpoint={endpoint} token="share" busy={false} onError={() => setProblems(count => count + 1)} />
    <CommentSignIn onRefresh={() => {}} />
    <button id="fail" onClick={() => setNotice("Could not copy link")}>Fail</button>
    <button id="succeed" onClick={() => showSuccess("Comment link copied")}>Succeed</button>
    <output>{problems}</output>
    <CommentToast />
  </main>;
}

createRoot(document.getElementById("root")!).render(<StrictMode>
  <UiProvider t={text => text} path={path => path}><CommentToastProvider><Details /></CommentToastProvider></UiProvider>
</StrictMode>);
