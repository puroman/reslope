import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { Directory, File } from "expo-file-system";
import { Platform } from "react-native";
import { z } from "zod";
import { t } from "@/i18n";

// A kept copy is one folder: `copy.json`, and the files beside it under their numbers. What is in it came from a page that nobody vouches for, so
// all of it is checked before a web view gets it, and a copy with anything odd in it does not open at all.

/** The two forms that the server gives an artifact, also with a list of hosts. Anything more would open a copy wider than its original. */
const policy = /^sandbox( allow-downloads)? allow-forms allow-modals allow-popups allow-scripts(; connect-src( [\x21-\x2b\x2d-\x3a\x3c-\x7e]+)+)?$/;
/** What the server sends with a file, and all that a copy keeps of it. */
export const keptHeaders = z.strictObject({
  "content-type": z.string().regex(/^[a-z]+\/[a-z\d.+-]+(; charset=utf-8)?$/),
  "content-security-policy": z.string().regex(policy),
  "referrer-policy": z.literal("no-referrer"),
  "x-content-type-options": z.literal("nosniff"),
  "access-control-allow-origin": z.literal("*"),
});
const isPdf = ({ headers }: { headers: Record<string, string> }) => headers["content-type"] === "application/pdf";
const index = z.strictObject({
  form: z.literal(1),
  server: z.url({ protocol: /^https?$/ }),
  /** The paths that the pages begin with. A second one came if the address was renewed while the copy was loading. */
  roots: z.array(z.string().regex(/^(\/[\w.~-]+)*\/api\/preview\/[^/?#\s%]+\/$/)).min(1).max(20),
  /** The page to begin with, as one of `files`. */
  start: z.string(),
  /** Each one's place in the list is its name in the folder. The artifact's address itself has no path. */
  files: z.array(z.strictObject({ path: z.string().refine(path => !path || canonicalPreviewPath(path, true) === path), size: z.int().min(0), headers: keptHeaders })).min(1).max(20_000),
}).refine(({ files, start }) => {
  const first = files.find(({ path }) => path === start);
  // A document is its PDF and nothing else. Neither the name nor the type alone makes one.
  return first && new Set(files.map(({ path }) => path)).size === files.length && isPdf(first) === /\.pdf$/i.test(start) && (!isPdf(first) || files.length === 1);
});
export type CopyIndex = z.infer<typeof index>;

/** What `ArtifactView` shows. */
export interface OpenCopy {
  /** No other copy has the same. */
  folder: string;
  /** Where the original is. */
  server: string;
  /** The path of its first page. */
  path: string;
  /** For the web view, which looks a path up in it and opens nothing else. With `pdf`, Android draws the pages and names each one so. */
  kept: string;
}

/** Nothing if the copy is not whole or not as the app wrote it. */
export function openCopy(folder: Directory): OpenCopy | undefined {
  try {
    const { server, roots, start, files } = index.parse(JSON.parse(new File(folder, "copy.json").textSync()));
    if (!files.every(({ size }, number) => { const file = new File(folder, String(number)); return file.exists && file.size === size; })) return;
    // Under https a browser loads nothing without it. An iPhone does not know that of a copy's address, so there the policy says it.
    const secure = Platform.OS === "ios" && server.startsWith("https:") ? "; upgrade-insecure-requests" : "";
    const known = new Map(files.map(({ path, headers }, number) => [path, [number, { ...headers, "content-security-policy": headers["content-security-policy"] + secure }]]));
    // As the server does: a folder shows its index, and the address itself the first page.
    for (const [path, file] of known) if (path.endsWith("/index.html")) for (const end of [-11, -10]) if (!known.has(path.slice(0, end))) known.set(path.slice(0, end), file);
    if (!known.has("")) known.set("", known.get(start)!);
    return {
      folder: folder.uri, server, path: roots[0] + start.split("/").map(encodeURIComponent).join("/"),
      kept: JSON.stringify({ folder: folder.uri, roots, files: Object.fromEntries(known), ...isPdf(files.find(({ path }) => path === start)!) && { pdf: t("Page {n} of {count}") } }),
    };
  } catch { /* As if it were not there. */ }
}
