import { participantTone } from "@reslope/contracts/directory";
import { cn } from "@reslope/ui/cn";
import { cva } from "class-variance-authority";
import UserAvatar from "../user-avatar";

export const avatarTones = [
  "bg-(--color-avatar-0)", "bg-(--color-avatar-1)", "bg-(--color-avatar-2)", "bg-(--color-avatar-3)",
  "bg-(--color-avatar-4)", "bg-(--color-avatar-5)", "bg-(--color-avatar-6)", "bg-(--color-avatar-7)",
];

const avatarVariants = cva(
  "ds-avatar inline-grid flex-none place-items-center overflow-hidden rounded-full font-medium [&_img]:size-full [&_img]:object-cover",
  {
    variants: {
      size: {
        sm: "size-5 text-2xs",
        md: "size-7 text-2xs sm:size-6",
        lg: "size-8 text-2xs sm:size-7",
        xl: "size-10 text-base sm:text-sm",
      },
      neutral: {
        true: "bg-(--color-bg-active) text-(--color-text-secondary)",
        false: "text-(--color-on-avatar)",
      },
    },
  },
);

export function Avatar({ name, src, participantId, tone, neutral = false, size = "sm", decorative = false, className }: {
  name: string;
  src?: string | null;
  participantId?: string;
  tone?: number;
  neutral?: boolean;
  size?: "sm" | "md" | "lg" | "xl";
  decorative?: boolean;
  className?: string;
}) {
  const color = neutral ? undefined : tone ?? participantTone(participantId ?? name);
  return <span className={cn(avatarVariants({ size, neutral }), color !== undefined && (avatarTones[color] ?? avatarTones[0]), className)}
    data-size={size} data-tone={color} data-neutral={neutral || undefined}
    role={decorative ? undefined : "img"} aria-label={decorative ? undefined : name} aria-hidden={decorative || undefined}>
    <UserAvatar name={name} src={src} />
  </span>;
}
