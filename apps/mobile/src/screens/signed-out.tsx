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
        message={t("{name} didn’t confirm it, so your account there may still list this phone. To remove it, open Connected applications and disconnect “Reslope app”.", { name })}
        cancel={t("Close")}
        action={t("Open in browser")}
        onCancel={closeLeft}
        onAction={() => { closeLeft(); openInBrowser(baseUrl, "/account?tab=connections"); }}
      />
    </>
  );
}
