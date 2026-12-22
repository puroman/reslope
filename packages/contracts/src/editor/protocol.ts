/** Tag on every message between the editor and the page it frames. Either side ignores anything else. */
export const EDITOR_PROTOCOL = "reslope-editor/1";

export const EDITOR_NONCE_HEADER = "x-reslope-editor-nonce";
export const EDITOR_VERSION_HEADER = "x-reslope-editor-version";

// Tabs opened before versioned messages still send this prefix when saving edits.
export const LEGACY_MESSAGE_PREFIX = "ah-editor:";

/** Attribute that ties an element to its place in the source: key, element number, one flag per text. */
export const TEXT_MARK = "data-reslope-text";

/** Marks from another session, such as ones saved into a page by accident, carry another key. */
export const markKey = (nonce: string) => nonce.slice(-6);

export type EditorMessage = { protocol: typeof EDITOR_PROTOCOL; nonce: string } & (
  | { type: "ping" | "save" }
  | { type: "saved"; patches: { el: number; i: number; text: string }[] }
  | { type: "mode"; preview: boolean }
);

export interface FrameMessage {
  protocol?: unknown;
  nonce?: unknown;
  type?: "ready" | "dirty" | "stats" | "unmappable" | "mode" | "patch";
  count?: number;
  reason?: unknown;
  preview?: unknown;
  patches?: unknown;
  editable?: unknown;
  script?: unknown;
  structure?: unknown;
  copied?: unknown;
}
