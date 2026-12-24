import { ConfirmProvider, LucideProvider, Button, ButtonLink } from "@reslope/ui/design";
import { useCallback, useState } from "react";
import { useLocation } from "react-router";
import Editor from "@reslope/ui/editor/editor";
import VersionPicker from "@reslope/ui/editor/version-picker";
import { EditorProvider } from "@reslope/ui/editor/runtime";
import { withShareContext } from "@reslope/ui/editor/links";
import { notifyAuthChange } from "@reslope/ui/account/session-change";
import { useUi } from "@reslope/ui/runtime";
import type { ShellPage } from "./presentation";
import { loginPath } from "./paths";
import { bindArtifactHost } from "./artifact-host";

const replaceUrl = (href: string) => window.history.replaceState(window.history.state, "", href);

export function EditorPage({ data }: { data: Extract<ShellPage, { page: "editor" }> }) {
  const { t, path, request, json, Link } = useUi();
  const location = useLocation();
  const shareToken = new URLSearchParams(location.search).get("share") || undefined;
  const editorRequest = useCallback<typeof fetch>((input, init) =>
    request(typeof input === "string" ? withShareContext(input) : input, init), [request]);
  const binding = data.editor.mode === "source" ? data.editor.source.dataRuntime?.binding : undefined;
  const bindPreviewData = useCallback((frame: HTMLIFrameElement, versionId: string) => {
    if (binding) return bindArtifactHost(frame, { binding, slug: data.slug, versionId, shareToken, readOnly: true }, request).dispose;
  }, [binding, data.slug, shareToken, request]);
  const navigate = useCallback((href: string) => window.location.assign(path(href)), [path]);
  const [error, setError] = useState(false);
  if (data.editor.mode === "denied") {
    const signedIn = Boolean(data.account?.user), loginEnabled = data.account?.oidcEnabled;
    const label = data.account?.user?.email || data.account?.user?.displayName;
    const viewingHref = shareToken ? "/v/" + encodeURIComponent(shareToken) : "/s/" + encodeURIComponent(data.slug);
    const signIn = async (switchAccount = false) => {
      const url = path(loginPath(window.location.pathname + window.location.search + window.location.hash));
      try {
        if (switchAccount) { await json("/api/v1/auth/logout", { method: "POST" }); notifyAuthChange(); }
        window.location.assign(url + (switchAccount ? "&switch_account=1" : ""));
      } catch { setError(true); }
    };
    return <main id="main" className="grid min-h-[70vh] place-content-center justify-items-center gap-4 p-8 text-center text-base/6 sm:text-sm/5.5">
      <h1 className="m-0 text-2xl/8 font-semibold tracking-tight">{t("Access denied")}</h1>
      <p className="m-0 max-w-lg text-(--color-text-secondary)">{t(!signedIn && loginEnabled ? "You are not signed in. Sign in, then try opening this link again."
        : data.editor.readable ? "You do not have permission to edit this site. Contact the site owner or the person who sent you the link to request edit access."
        : signedIn ? "Your current account does not have access to this site. Contact the site owner or the person who sent you the link, then retry once access is granted."
        : "You do not have access to this site. Contact the site owner or the person who sent you the link, then retry once access is granted.")}</p>
      {label && <p className="m-0 text-muted-foreground">{t("Current account: {account}", { account: label })}</p>}
      {!signedIn && loginEnabled
        ? <Button variant="primary" size="md" onClick={() => void signIn()}>{t("Sign in and retry")}</Button>
        : <Button variant="primary" size="md" onClick={() => window.location.reload()}>{t("Retry access")}</Button>}
      {signedIn && loginEnabled && <Button variant="secondary" size="md" onClick={() => void signIn(true)}>{t("Switch account")}</Button>}
      {error && <p role="alert" className="m-0 text-destructive">{t("Could not sign out. Please try again.")}</p>}
      {data.editor.readable && <ButtonLink component={Link} variant="secondary" size="md" href={viewingHref}>{t("Back to site")}</ButtonLink>}
      <ButtonLink component={Link} variant="secondary" size="md" href="/">{t("Back to home")}</ButtonLink>
    </main>;
  }
  return <main id="main" className="editor-page"><LucideProvider><ConfirmProvider><EditorProvider value={{ request: editorRequest, navigate, replaceUrl, bindPreviewData }}>
    {data.editor.mode === "picker" ? <VersionPicker {...data.editor.picker} shareToken={shareToken} />
      : <Editor {...data.editor.source} shareToken={shareToken} />}
  </EditorProvider></ConfirmProvider></LucideProvider></main>;
}
