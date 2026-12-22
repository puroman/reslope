import type { ReaderVersion } from "./browser";

export interface EditorVersion extends ReaderVersion {
  entry: string;
  byteSize: number;
}

export interface EditorBase {
  id: string;
  label: string;
  createdAt: number;
}

export interface EditorSource {
  slug: string;
  title: string;
  kind: "single" | "folder";
  entry: string;
  versionId: string;
  latestVersionId: string;
  officialBase: boolean;
  baseVersion?: EditorBase;
  canEdit: boolean;
  canPickVersion: boolean;
  connectSrc: string[];
  forkData?: boolean;
  dataRuntime?: { binding: string; bootstrap?: string };
  files: { path: string; content: string; editable: boolean }[];
}

export interface EditorPicker {
  slug: string;
  title: string;
  kind: "single" | "folder";
  versions: EditorVersion[];
  currentVersionId: string;
  currentEntry: string;
  notice: string | null;
}

export type EditorPage =
  | { mode: "source"; source: EditorSource }
  | { mode: "picker"; picker: EditorPicker }
  | { mode: "reader" }
  | { mode: "denied"; readable: boolean };
