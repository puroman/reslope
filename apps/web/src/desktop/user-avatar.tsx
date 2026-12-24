import { avatarInitial } from "@reslope/ui/user-avatar";

/** Takes the place of `packages/ui/user-avatar.tsx`: a picture would come from another host, so the initial is shown. */
export default function UserAvatar({ name }: { name: string | null | undefined; src?: string | null }) {
  return <>{avatarInitial(name)}</>;
}
