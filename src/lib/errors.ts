class ClientError extends Error {
  constructor(message: string) { super(message); this.name = new.target.name; }
}

export class BadRequestError extends ClientError {
  readonly statusCode = 400;
  constructor(message: string) { super(message); }
}

type Usage = { kind: "bytes" | "sites"; limit: number; requested: number; used: number };
export class QuotaExceededError extends ClientError {
  readonly statusCode = 403;
  readonly code = "quota_exceeded";
  constructor(message: string, readonly details: Usage) { super(message); }
}

type ImageFailure = "image_unavailable" | "image_too_large" | "image_invalid" | "image_limit";
export class CommentImageError extends ClientError {
  constructor(public statusCode: number, public code: ImageFailure, message: string) { super(message); }
}

/** The page does not have a quote exactly once. `places` shows the first few with the words around them. */
export class CommentQuoteError extends ClientError {
  readonly statusCode = 422;
  readonly code: "quote_not_found" | "quote_not_unique";
  constructor(readonly count: number, readonly places: string[]) {
    super(count ? `The page has this quote ${count} times` : "The page does not have this quote");
    this.code = count ? "quote_not_unique" : "quote_not_found";
  }
}

/** A new artifact would open to other people than the person was told. */
export class AccessChangedError extends ClientError {
  readonly statusCode = 409;
  readonly code = "access_changed";
  constructor() { super("Who can open this has changed. Check it, then upload again."); }
}

class Conflict extends ClientError {
  readonly statusCode = 409;
  readonly retryable = true;
}
export class SourceChangedError extends Conflict {
  readonly code = "source_changed";
  constructor() { super("The source artifact changed while it was being copied; fork it again"); }
}
export class UploadConflictError extends Conflict {
  readonly code = "upload_conflict";
  constructor() { super("Concurrent upload; retry the same file upload after a short delay"); }
}
