import { useData } from "@/data";
import { t } from "@/i18n";
import { Alert } from "@/parts/alert";
import { Message } from "@/parts/message";

/** Says on the page that comes next that the person is signed out, and what to do if the server has not confirmed it. */
export function SignedOut() {
  const { accounts: { left }, closeLeft, openInBrowser } = useData();
  const { name = "", baseUrl = "", confirmed = true } = left ?? {}, title = t("Signed out of {name}", { name });
  return (
    <>
      {left && confirmed && <Message text={title} onDone={closeLeft} />}
      <Alert
        open={!confirmed}
        title={title}
        message={t("This phone is signed out, but the app couldn’t tell the server. Your account there may still list the phone as “Reslope app”. You can remove it in the browser.")}
        cancel={t("Close")}
        action={t("Open in browser")}
        onCancel={closeLeft}
        onAction={() => { closeLeft(); openInBrowser(baseUrl, "/account?tab=connections"); }}
      />
    </>
  );
}
