import { cn } from "../cn";
import { Avatar } from "../design";
import type { CardParticipant } from "../feed/model";
import { useUi } from "../runtime";

const ROLES: Record<CardParticipant["role"], string> = { author: "Author", committer: "Committed", commenter: "Commented" };

/** The faces of those who made or discussed the artifact. The label names every one of them. */
export default function ReaderPeople({ participants = [], max = 3, className }: { participants?: readonly CardParticipant[]; max?: number; className?: string }) {
  const { t } = useUi();
  if (!participants.length) return null;
  const label = participants.map(person => `${person.name} (${t(ROLES[person.role])})`).join(" · ");
  const more = participants.length - max;
  return <span className={cn("reader-people inline-flex flex-none items-center [&>:not(:first-child)]:-ms-2", className)} role="img" aria-label={label} title={label}>
    {participants.slice(0, max).map((person, index) => {
      const identity = "id" in person ? { participantId: person.id } : { tone: person.tone };
      return <Avatar key={identity.participantId ?? index} {...identity} name={person.name} src={person.avatarUrl} className="border-2 border-(--color-bg-raised)" size="lg" decorative />;
    })}
    {more > 0 && <span className="ps-3 text-[13px]/[18px] font-medium text-(--color-text-secondary) tabular-nums sm:text-xs/4">+{more}</span>}
  </span>;
}
