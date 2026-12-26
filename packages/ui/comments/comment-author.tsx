import type { CommentMessage } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Avatar } from "../design";
import { bodyText, quietText } from "./classes";
import { useLocale, useT } from "./locale";
import { timeAgo } from "./presentation";

export function CommentAuthor({ message, userId }: { message: CommentMessage; userId?: string }) {
  const t = useT(), locale = useLocale();
  const written = new Date(message.createdAt);
  const name = message.authorDisplayName || t("Participant");
  return <div className={cn("comment-author flex items-center gap-2 pe-16 whitespace-nowrap pointer-coarse:pe-21", quietText)}>
    <Avatar className="comment-avatar" size="lg" decorative name={name} participantId={message.authorUserId} src={message.authorAvatarUrl} />
    <span className={cn("flex min-w-0 gap-1 text-foreground", bodyText)}>
      <b className="truncate font-medium" title={name}>{name}</b>{message.authorUserId === userId && <span>{t("(you)")}</span>}
    </span>
    <time dateTime={written.toISOString()} title={written.toLocaleString(locale)}>{timeAgo(message.createdAt, t, locale)}{message.editedAt && ` · ${t("edited")}`}</time>
  </div>;
}
