import type { CommentMessage } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Avatar } from "../design";
import { relTime } from "../rel-time";
import { bodyText, quietText } from "./classes";
import { useLocale, useT } from "./locale";

export function CommentAuthor({ message, userId }: { message: CommentMessage; userId?: string }) {
  const t = useT(), locale = useLocale();
  const written = new Date(message.createdAt);
  const name = message.authorDisplayName || t("Participant");
  return <div className={cn("comment-author flex flex-wrap items-center gap-x-2 pe-16", quietText)}>
    <Avatar className="comment-avatar me-0.5" size="lg" decorative name={name} participantId={message.authorUserId} src={message.authorAvatarUrl} />
    <b className={cn("font-medium text-foreground wrap-anywhere", bodyText)}>{name}{message.authorUserId === userId && ` ${t("(you)")}`}</b>
    <time dateTime={written.toISOString()} title={written.toLocaleString(locale)}>{relTime(message.createdAt, t, locale)}</time>
    {message.editedAt && <span>{t("Edited")}</span>}
  </div>;
}
