import type { CardParticipant } from "./model";
import { Avatar } from "../design/avatar";
import { Chip } from "../design/chip";
import { useUi } from "../runtime";
import "./feed.css";

export default function Faces({
  participants,
  max = 3,
  neutral,
}: {
  participants?: readonly CardParticipant[];
  max?: number;
  neutral?: boolean;
}) {
  const { t } = useUi();
  if (!participants || participants.length === 0) return null;

  const roleLabel = (role: CardParticipant["role"]) =>
    role === "author" ? t("Author") : role === "committer" ? t("Committed") : t("Commented");

  const tooltip = participants.map((p) => `${p.name} (${roleLabel(p.role)})`).join(" · ");
  const shown = participants.slice(0, max);
  const overflow = participants.length - shown.length;

  return (
    <span className="lib-faces" title={tooltip} aria-label={tooltip}>
      {shown.map((person, index) => (
        <Avatar key={"id" in person ? person.id : index} name={person.name} src={person.avatarUrl} neutral={neutral}
          participantId={"id" in person ? person.id : undefined} tone={"tone" in person ? person.tone : undefined} decorative />
      ))}
      {overflow > 0 && <Chip>+{overflow}</Chip>}
    </span>
  );
}
