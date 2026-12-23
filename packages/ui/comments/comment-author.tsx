import type { CommentMessage } from "@reslope/contracts/discussions/contracts";
import { Avatar } from "../design";
import { relTime } from "../rel-time";
import { useLocale, useT } from "./locale";

export function CommentAuthor({ message, userId }: { message: CommentMessage; userId?: string }) {
  const t = useT(), locale = useLocale();
  const written = new Date(message.createdAt);
  const name = message.authorDisplayName || t("Participant");
  return <div className="comment-author">
    <Avatar className="comment-avatar" size="lg" decorative name={name} participantId={message.authorUserId} src={message.authorAvatarUrl} />
    <b>{name}{message.authorUserId === userId && ` ${t("(you)")}`}</b>
    <time dateTime={written.toISOString()} title={written.toLocaleString(locale)}>{relTime(message.createdAt, t, locale)}</time>
    {message.editedAt && <span>{t("Edited")}</span>}
  </div>;
}
