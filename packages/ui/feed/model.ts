import type { ComponentType, AnchorHTMLAttributes } from "react";
import type { FeedSite, DirectoryCardDetails, DirectoryParticipant } from "@reslope/contracts/directory";

export type CardParticipant = Omit<DirectoryParticipant, "tone"> & ({ id: string } | { tone: number });
export type CardSite = Pick<FeedSite, "slug" | "title" | "kind" | "updatedAt"> &
  Partial<Pick<FeedSite, "description" | "authorName" | "relationship" | "tags" | "thumbnailVersion" | "illustration" | "documentFormat" | "access" | "visibility" | "dataUpdatedAt" | "status">> &
  Omit<Partial<DirectoryCardDetails>, "participants"> & { participants?: readonly CardParticipant[] };
export type SiteAnchor = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { slug: string; href: string }>;
