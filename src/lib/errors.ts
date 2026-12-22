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

type ImageFailure = "image_unavailable" | "image_too_large" | "image_invalid";
export class CommentImageError extends ClientError {
  constructor(public statusCode: number, public code: ImageFailure, message: string) { super(message); }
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
