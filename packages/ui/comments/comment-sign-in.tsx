import { Button } from "../design";
import { useUi } from "../runtime";

/** Signing in happens in another tab, so that a comment being written here is not lost. */
export default function CommentSignIn({ onRefresh, busy }: { onRefresh: () => void; busy?: boolean }) {
  const { t, path } = useUi();
  const { pathname, search, hash } = window.location;
  return <div className="comment-login">
    <a href={path(`/api/auth/login?return_to=${encodeURIComponent(pathname + search + hash)}`)} target="_blank" rel="noreferrer">
      {t("Sign in to comment (opens a new tab)")}
    </a>
    <p>{t("Your draft stays here. After signing in, return to this tab and refresh access.")}</p>
    <Button variant="secondary" size="sm" disabled={busy} onClick={onRefresh}>{t("Refresh access")}</Button>
  </div>;
}
