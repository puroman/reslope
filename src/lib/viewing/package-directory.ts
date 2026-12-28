import { checkTree } from "@/lib/archives/tree";
import { BadRequestError } from "@/lib/errors";
import { packageDirectoryStyle } from "@/lib/package-directory-style";
import { safeRelativePath } from "@/lib/storage/rules/paths";
import { opensAsPage, PACKAGE_DIR, type PackageFile } from "@reslope/contracts/package-contract";
import type { Translator } from "@reslope/contracts/i18n";
import { escapeHtml } from "./page";

/** A path someone may use inside a package. The folder that holds the package's own records is reserved. */
export function packagePath(input: string): string {
  const path = safeRelativePath(input, "package");
  if (path.split("/").some(part => part.toLowerCase() === PACKAGE_DIR)) throw new BadRequestError(`Package path is reserved or unsupported; rename this entry and upload again: ${input}`);
  return path;
}

export function checkPackage(files: PackageFile[], directories: string[], limits: Parameters<typeof checkTree>[2]): void {
  checkTree(files.map(({ path, size }) => ({ path: packagePath(path), size })), directories.map(packagePath), limits);
}

const svg = (attributes: string, shape: string) => `<svg ${attributes} fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">${shape}</svg>`;
const CHEVRON = svg('class="chevron" viewBox="0 0 12 12"', '<path d="m4 2 4 4-4 4"/>');
const SHEET = '<path d="M14 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9Zm0 0v7h7"/>';
const FOLDER = '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>';
const TYPES: [type: string, names: RegExp, mark: string][] = [
  ["code", /\.(html?|css|m?js|json|xml|tsx?|jsx|py|sh)$/i, '<path d="m9 13-3 3 3 3m6-6 3 3-3 3"/>'],
  ["image", /\.(png|jpe?g|gif|webp|avif|svg|ico)$/i, '<circle cx="8" cy="11" r="1"/><path d="m5 19 4-4 3 3 3-4 4 5"/>'],
  ["media", /\.(mp[34]|mov|m4a|webm|ogg|wav)$/i, '<path d="m10 11 6 4-6 4Z"/>'],
  ["archive", /\.(zip|rar|7z|gz|tar|tgz)$/i, '<path d="M10 3v3h3v3h-3v3h3v3h-3v3h3"/>'],
  ["sheet", /\.(csv|xlsx?|ods)$/i, '<path d="M6 12h12M6 16h12M10 9v11M14 9v11"/>'],
  ["text", /\.(txt|md|pdf|docx?|pptx?)$/i, '<path d="M7 12h10M7 16h10"/>'],
  ["file", /$/, ""],
];
const icon = (type: string, shape: string) => svg(`class="icon" data-file-type="${type}" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"`, shape);

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const [divisor, unit] = bytes < 1024 ** 2 ? [1024, "KiB"] : [1024 ** 2, "MiB"];
  return `${(bytes / divisor).toLocaleString("en", { maximumFractionDigits: 1 })} ${unit}`;
}

function fileRow(file: PackageFile): string {
  const { path, size } = file;
  const [type, , mark] = TYPES.find(([, names]) => names.test(path))!;
  const row = `${icon(type, SHEET + mark)}<span class="name">${escapeHtml(path.split("/").pop()!)}</span><small>${fileSize(size)}</small>`;
  return `<li data-path="${escapeHtml(path)}">${opensAsPage(file) ? linkTo(path, row) : `<div class="file-row">${row}</div>`}</li>`;
}
const linkTo = (path: string, row: string) => `<a class="file-row" href="${escapeHtml(path.split("/").map(encodeURIComponent).join("/"))}">${row}</a>`;

/** Brings a list that an earlier release stored up to date: closed folders, and a link to each file that opens by now. */
export function refreshDirectory(html: string, files: PackageFile[]): string {
  const opening = new Map(files.filter(opensAsPage).map(({ path }) => [escapeHtml(path), path]));
  return html.replaceAll("<details open>", "<details>").replace(/(<li data-path="([^"]*)">)<div class="file-row">([^]*?)<\/div>(?=<\/li>)/g, (line, start: string, name: string, row: string) => {
    const path = opening.get(name);
    return path === undefined ? line : start + linkTo(path, row);
  });
}

type Folder = Map<string, Folder | PackageFile>;
function grow(files: PackageFile[], directories: string[]): Folder {
  const root: Folder = new Map();
  const folderAt = (names: string[]) => names.reduce<Folder>((folder, name) => {
    if (!folder.has(name)) folder.set(name, new Map());
    return folder.get(name) as Folder;
  }, root);
  for (const directory of directories) folderAt(directory.split("/"));
  for (const file of files) {
    const names = file.path.split("/"), name = names.pop()!;
    folderAt(names).set(name, file);
  }
  return root;
}

/** Runs inside the page. */
function bindControls() {
  for (const button of document.querySelectorAll<HTMLElement>("[data-expand]")) button.addEventListener("click", () => {
    for (const folder of document.querySelectorAll("details")) folder.open = button.dataset.expand === "true";
  });
}

/** The page a package opens on when it has no index page of its own. `styles` are the deployment's design tokens. */
export function directoryPage(files: PackageFile[], directories: string[], title: string, styles: string, t: Translator): string {
  const text = (key: string) => escapeHtml(t(key));
  const list = (folder: Folder): string => [...folder]
    .sort(([a, one], [b, other]) => Number(!(one instanceof Map)) - Number(!(other instanceof Map)) || a.localeCompare(b, "en"))
    .map(([name, entry]) => entry instanceof Map
      ? `<li><details><summary>${CHEVRON}${icon("folder", FOLDER)}<span class="name">${escapeHtml(name)}</span></summary><ul>${list(entry) || `<li class="empty">${text("Empty folder")}</li>`}</ul></details></li>`
      : fileRow(entry)).join("");
  const tree = grow(files, directories), control = (open: boolean, label: string) =>
    `<button type="button" data-expand="${open}" aria-controls="file-tree">${text(label)}</button>`;
  const controls = [...tree.values()].some(entry => entry instanceof Map)
    ? `<div class="actions">${control(true, "Expand all")}${control(false, "Collapse all")}</div>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${styles}${packageDirectoryStyle}</style></head><body><main><header class="toolbar"><div><h1>${escapeHtml(title)}</h1><p>${text("File directory")} · ${files.length}</p></div>${controls}</header><div class="tree" id="file-tree"><ul>${list(tree)}</ul></div></main>${controls && `<script>(${bindControls})();</script>`}</body></html>`;
}
