/** A server that keeps tags on collections (`folder-tags`) always sends the list, also an empty one. Without it, nobody is offered to set them. */
export type Folder = { id: string; name: string; createdAt: number; tags?: string[] };
export type FolderState = { folders: Folder[]; assign: Record<string, string> };

export const MAX_FOLDER_NAME = 40;
export const MAX_FOLDERS = 50;
export const FOLDERS_KEY = "sites:folders:v1";
const blank = (): FolderState => ({ folders: [], assign: {} });
export const EMPTY_FOLDERS = blank();

/** The cut can leave half an emoji, which breaks `encodeURIComponent`, or a last space. A clean name stays as it is. */
export const normalizeFolderName = (value: string) =>
  value.trim().replace(/\s+/g, " ").substring(0, MAX_FOLDER_NAME).replace(/[\s\p{Surrogate}]+/gu, " ").trim();
export function newFolderId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  return "f_" + (uuid?.replaceAll("-", "").substring(0, 12) ?? Math.random().toString(36).substring(2, 10) + Date.now().toString(36));
}

export function serializeFolders({ folders, assign }: FolderState) {
  return JSON.stringify({ v: 1, folders, assign });
}

export function parseFolders(value: string | null, untitled = "Untitled folder"): FolderState {
  let saved;
  try { saved = JSON.parse(value ?? "null"); } catch { return blank(); }
  if (!Array.isArray(saved?.folders)) return blank();
  const entries = new Map<string, Folder>();
  for (const item of saved.folders) {
    const id = typeof item?.id === "string" && item.id.trim();
    if (!id || entries.has(id)) continue;
    const title = typeof item.name === "string" && normalizeFolderName(item.name);
    const tags = Array.isArray(item.tags) ? item.tags.filter((tag: unknown) => typeof tag === "string") : [];
    entries.set(id, { id, name: title || untitled, createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0, ...(tags.length && { tags }) });
    if (entries.size === MAX_FOLDERS) break;
  }
  const links = saved.assign;
  const state = blank();
  state.folders = Array.from(entries.values());
  if (links && typeof links === "object" && !Array.isArray(links)) {
    for (const [key, id] of Object.entries(links)) {
      if (key && typeof id === "string" && entries.has(id)) state.assign[key] = id;
    }
  }
  return state;
}

const position = (state: FolderState, id: string) => state.folders.findIndex(folder => folder.id === id);

export function createFolder(state: FolderState, title: string, id: string, createdAt: number) {
  const name = normalizeFolderName(title);
  if (!id || !name || position(state, id) >= 0 || state.folders.length >= MAX_FOLDERS) return state;
  return { ...state, folders: state.folders.concat({ id, name, createdAt }) };
}

export function renameFolder(state: FolderState, id: string, title: string) {
  const index = position(state, id);
  const name = normalizeFolderName(title);
  if (index < 0 || !name) return state;
  const folders = state.folders.slice();
  folders[index] = { ...folders[index], name };
  return { ...state, folders };
}

export function deleteFolder(state: FolderState, id: string): FolderState {
  if (position(state, id) < 0) return state;
  const assign = { ...state.assign };
  for (const key of Object.keys(assign)) if (assign[key] === id) delete assign[key];
  return { assign, folders: state.folders.filter(folder => folder.id !== id) };
}

export function assignSite(state: FolderState, slug: string, destination: string | null) {
  if (!slug || state.assign[slug] === destination) return state;
  if (destination === null ? !(slug in state.assign) : position(state, destination) < 0) return state;
  const assign = { ...state.assign };
  if (destination === null) delete assign[slug];
  else assign[slug] = destination;
  return { ...state, assign };
}
