import { participantTone } from "@reslope/contracts/directory";
import UserAvatar from "../user-avatar";
import "./avatar.css";

export function Avatar({ name, src, participantId, tone, neutral, size = "sm", decorative = false, className }: {
  name: string;
  src?: string | null;
  participantId?: string;
  tone?: number;
  neutral?: boolean;
  size?: "sm" | "md" | "lg" | "xl";
  decorative?: boolean;
  className?: string;
}) {
  return <span className={className ? `ds-avatar ${className}` : "ds-avatar"} data-size={size} data-tone={neutral ? undefined : tone ?? participantTone(participantId ?? name)} data-neutral={neutral || undefined}
    role={decorative ? undefined : "img"} aria-label={decorative ? undefined : name} aria-hidden={decorative || undefined}>
    <UserAvatar name={name} src={src} />
  </span>;
}
