import type { CommentAccessFacts } from "@/lib/comments/permissions";
import type {
  CommentAttachment, CommentMessage, CommentScope, CommentSpace, CommentThread,
} from "@reslope/contracts/discussions/contracts";

export type Row = Record<string, unknown>;
export type Query = (sql: string, params?: readonly (string | number | null)[]) => Promise<Row[]>;

/** Who is reading. Every answer about access comes from here, so all reads share one rule. */
export interface DiscussionViewer {
  userId: string | null;
  site: { id: string; currentVersionId: string; officialVersionId?: string | null };
  access(scope: CommentScope): Promise<CommentAccessFacts>;
  canReadVersion(versionId: string): Promise<boolean>;
  canEdit(): Promise<boolean>;
  /** Holds an editing role here, rather than editing only because the main link lets viewers edit. */
  isEditor(): Promise<boolean>;
  /** The column over `u` with the name of a person that this viewer may see. */
  nameColumn(): Promise<string>;
  versions(): Promise<Map<string, { number: number; createdAt: number; entry: string; packagePaths: boolean }>>;
}

export const fail = (statusCode: number, message: string): never => {
  throw Object.assign(new Error(message), { statusCode });
};

/** At most `limit` characters, and never half of an emoji: Postgres refuses to store one. */
export const cut = (text: string, limit = text.length) => text.slice(0, limit).replace(/\p{Surrogate}/gu, "");

/** Collects query parameters. `bind` returns the placeholder for the value it adds. */
export function parameters(...values: (string | number | null)[]) {
  const params = [...values];
  const bind = (value: string | number | null) => `$${params.push(value)}`;
  return { params, bind, list: (items: readonly string[]) => items.map(bind).join(",") };
}

// SQLite can return a JSON column as text, PostgreSQL as a decoded value.
const json = <T>(raw: unknown): T => typeof raw === "string" ? JSON.parse(raw) : raw as T;
const text = (raw: unknown) => raw == null ? null : String(raw);
const stamp = ({ id, revision, created_at }: Row) => ({ id: String(id), revision: Number(revision), createdAt: Number(created_at) });

export function spaceDTO({ id, site_id, version_id, created_at, kind, share_id }: Row): CommentSpace {
  const entry: CommentScope["entry"] = kind === "main" ? { kind } : { kind: "share", shareId: String(share_id) };
  return { id: String(id), siteId: String(site_id), versionId: String(version_id), entry, createdAt: Number(created_at) };
}

function threadDTO(row: Row): CommentThread {
  const { anchor, context_snapshot, space_id, created_by, updated_at, status, resolved_by, resolved_at, resolver_display_name } = row;
  const { result_version_id, result_associated_by, result_associated_at, result_actor_kind } = row;
  return {
    ...stamp(row), spaceId: String(space_id), createdBy: String(created_by), updatedAt: Number(updated_at),
    anchor: json(anchor), context: json(context_snapshot),
    resolution: status === "open" ? { status } : {
      status: "resolved", resolvedBy: String(resolved_by), resolvedAt: Number(resolved_at), resolvedByDisplayName: text(resolver_display_name),
    },
    resultVersionId: text(result_version_id),
    resultAssociation: result_associated_by == null ? null : {
      userId: String(result_associated_by), at: Number(result_associated_at), actorKind: result_actor_kind === "agent" ? "agent" : "user",
    },
  };
}

type Visible = Extract<CommentMessage["content"], { state: "visible" }>;
function content({ body, rich_content, deleted_at, deleted_by }: Row): CommentMessage["content"] {
  const rich = json<Omit<Visible, "state"> | null>(rich_content);
  if (deleted_at != null) return { state: "deleted", deletedAt: Number(deleted_at), deletedBy: String(deleted_by) };
  const visible: Visible = { state: "visible", body: rich?.body ?? String(body) };
  if (rich?.mentions?.length) visible.mentions = rich.mentions;
  if (rich?.format === "lightweight") visible.format = rich.format;
  return visible;
}

export function messageDTO(row: Row): CommentMessage {
  const { thread_id, author_user_id, is_root, edited_at, author_avatar_url, author_display_name } = row;
  const message: CommentMessage = {
    ...stamp(row), threadId: String(thread_id), authorUserId: String(author_user_id), isRoot: Number(is_root) === 1,
    content: content(row), editedAt: edited_at == null ? null : Number(edited_at),
  };
  if (typeof author_avatar_url === "string") message.authorAvatarUrl = author_avatar_url;
  if (author_display_name !== undefined) message.authorDisplayName = text(author_display_name);
  return message;
}

export function attachmentDTO({ id, name, mime_type, byte_size, width, height }: Row): CommentAttachment {
  return { id: String(id), name: String(name), mimeType: mime_type as CommentAttachment["mimeType"],
    byteSize: Number(byte_size), width: Number(width), height: Number(height) };
}

export type StoredThread = { thread: CommentThread; space: CommentSpace };

/** Loads threads with their space. Clauses use t for the thread and s for the space. */
export async function selectThreads(q: Query, clauses: string, params: readonly (string | number | null)[], name = "u.public_display_name"): Promise<StoredThread[]> {
  const rows = await q(`SELECT t.*, ${name} AS resolver_display_name, s.site_id, s.version_id, s.kind, s.share_id, s.created_at AS space_created_at
    FROM comment_threads t JOIN comment_spaces s ON s.id=t.space_id LEFT JOIN users u ON u.id=t.resolved_by ${clauses}`, params);
  return rows.map(row => ({
    thread: threadDTO(row), space: spaceDTO({ ...row, id: row.space_id, created_at: row.space_created_at }),
  }));
}

export function cursorEncode(filter: unknown, time: number, id: string): string {
  return Buffer.from(JSON.stringify({ filter, time, id })).toString("base64url");
}
export function cursorDecode(cursor: string | undefined, filter: unknown): { time: number; id: string } | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (JSON.stringify(value.filter) === JSON.stringify(filter) && Number.isSafeInteger(value.time) &&
        typeof value.id === "string" && value.id.length <= 128) return value;
  } catch { /* Reported below with every other malformed cursor. */ }
  return fail(400, "Invalid cursor");
}

export function commentSearchBodySql(alias: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error("Invalid SQL alias");
  return `COALESCE(${alias}.rich_content ->> 'body', ${alias}.body)`;
}
