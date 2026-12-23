import { useState } from "react";

export function avatarInitial(name: string | null | undefined): string {
  const first = Array.from((name ?? "").trim())[0];
  return first ? first.toUpperCase() : "?";
}

export function avatarSource(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

export default function UserAvatar({ name, src }: { name: string | null | undefined; src?: string | null }) {
  const url = avatarSource(src);
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return <>{avatarInitial(name)}</>;
  return (
    <img
      className="size-full rounded-full object-cover"
      src={url}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(url)}
    />
  );
}
