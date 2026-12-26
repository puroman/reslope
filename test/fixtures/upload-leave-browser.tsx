import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Progress } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { FeedUpload, UploadButton } from "@reslope/ui/upload/feed-upload";
import { useUploadLeaveGuard } from "@reslope/ui/upload/upload-leave-guard";
import { FixtureLocale } from "./ui-locale";

function Transfer() {
  const { t } = useUi();
  const [sending, setSending] = useState(false);
  const { dialog, hint, release } = useUploadLeaveGuard(sending, true, t);

  function accepted() {
    release();
    setSending(false);
  }

  return <main>
    <a href="/next">Library</a>
    <button id="send" onClick={() => setSending(true)}>Send files</button>
    <button id="accepted" onClick={accepted}>Process on server</button>
    <button id="fail" onClick={() => setSending(false)}>Stop with error</button>
    {sending && <Progress label="Transfer" value={42} />}
    {hint}
    {dialog}
  </main>;
}

const recovery = location.pathname === "/uploader";
if (recovery) Object.defineProperty(window, "crypto", { value: undefined });

createRoot(document.getElementById("root")!).render(
  <FixtureLocale locale="en">
    {recovery
      ? <FeedUpload account="curator" write={(url, init) => fetch(url, init)} published={() => {}} renderJob={id => <output>{id}</output>}><UploadButton /></FeedUpload>
      : <Transfer />}
  </FixtureLocale>,
);
