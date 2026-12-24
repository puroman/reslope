import { cn } from "../cn";
import { Button } from "../design";
import { useUi } from "../runtime";
import { bodyText, quietText } from "./classes";

/** Signing in happens in another tab, so that a comment being written here is not lost. */
export default function CommentSignIn({ onRefresh, busy, draft }: {
  onRefresh: () => void; busy?: boolean;
  /** Something was written here that has not been sent. */
  draft?: boolean;
}) {
  const { t, path } = useUi();
  const { pathname, search, hash } = window.location;
  return <div className={cn("comment-login grid justify-items-start gap-2 [.thread-scroll~&]:border-t [.thread-scroll~&]:border-border [.thread-scroll~&]:p-3", bodyText)}>
    <a className="font-medium underline-offset-3" href={path(`/api/auth/login?return_to=${encodeURIComponent(pathname + search + hash)}`)} target="_blank" rel="noreferrer">
      {t("Sign in to comment (opens a new tab)")}
    </a>
    <p className={cn("m-0", quietText)}>{draft && `${t("Your draft stays here.")} `}{t("After signing in, return to this tab and refresh access.")}</p>
    <Button variant="secondary" size="sm" disabled={busy} onClick={onRefresh}>{t("Refresh access")}</Button>
  </div>;
}
