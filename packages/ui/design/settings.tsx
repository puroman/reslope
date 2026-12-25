import type { ReactNode } from "react";
import { Row, Rows } from "./rows";
import { Skeleton } from "./skeleton";

export const SettingsRows = Rows;

/** `inline` keeps a small control beside the text on a phone, where a wide one goes below it. */
export function SettingsItem({ title, description, inline = false, children }: { title?: ReactNode; description?: ReactNode; inline?: boolean; children?: ReactNode }) {
  return <Row title={title} description={description} stackOnPhone={!inline}>{children}</Row>;
}

export function SettingsItemSkeleton({ description = true }: { description?: boolean }) {
  return <Row aria-hidden="true" data-loading="" stackOnPhone
    title={<Skeleton width="40%" height="var(--icon-sm)" />}
    description={description ? <Skeleton width="60%" height="var(--space-3)" /> : undefined} />;
}
