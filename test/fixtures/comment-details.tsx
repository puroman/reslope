import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { CommentBody } from "@reslope/ui/comments/comment-body";
import CommentSignIn from "@reslope/ui/comments/comment-sign-in";
import { CommentToast, CommentToastProvider, useCommentToast } from "@reslope/ui/comments/comment-toast";
import FollowDiscussion from "@reslope/ui/comments/follow-discussion";
import { UiProvider } from "@reslope/ui/runtime";

const endpoint = "/api/v1/artifacts/demo/comments";
/** The parts of a discussion that keep a state of their own. */
function Details() {
  const { setNotice, showSuccess } = useCommentToast();
  const [thread, select] = useState("t1");
  return <main className="comment-workspace">
    <p className="comment-body"><CommentBody format="lightweight" query="report"
      body="@Ada, the report is at https://example.test/report (draft). Run `make report`."
      mentions={[{ userId: "u-ada", label: "Ada", start: 0, end: 4 }]} /></p>
    {location.search === "?switch" && <button id="switch" onClick={() => select(thread === "t1" ? "t2" : "t1")}>Switch thread</button>}
    <FollowDiscussion key={thread} endpoint={`${endpoint}/${thread}`} shareToken="share" />
    <CommentSignIn onRefresh={() => {}} />
    <button id="fail" onClick={() => setNotice("Could not copy link")}>Fail</button>
    <button id="succeed" onClick={() => showSuccess("Comment link copied")}>Succeed</button>
    <CommentToast />
  </main>;
}

createRoot(document.getElementById("root")!).render(<StrictMode>
  <UiProvider t={text => text} path={path => path}><CommentToastProvider><Details /></CommentToastProvider></UiProvider>
</StrictMode>);
