import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import { packageLandingPage } from "@reslope/contracts/package-contract";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { listAudit } from "@/lib/db-sites";
import { liveNextSteps, type LiveNextSteps } from "@/lib/application/publication-live-hints";
import { getSiteView } from "@/lib/sites";
import { getStorage, safeRelativePath } from "@/lib/storage";
import type { Site, Version } from "@/lib/types";

const inlineJsonThreshold = 200_000;
const htmlBytes = 512 * 1024;
const scriptBytes = 64 * 1024;
const maxScripts = 2;
const recentAuditLimit = 64;
const dayMs = 24 * 60 * 60 * 1000;

const guide = (code: string, message: string) => ({
  code, message, tool: "reslope_guide", arguments: { topic: "data" },
});
const describeData = (code: string, message: string, slug: string) => ({
  code, message, tool: "reslope_data_read", arguments: { action: "describe", slug },
});
type DataNextStep = ReturnType<typeof guide> | ReturnType<typeof describeData>;

interface SourceSignals {
  largeInlineJson: boolean;
  sharedLocalStorage: boolean;
  dbCall: boolean;
}

function largeJson(text: string) {
  if (Buffer.byteLength(text) <= inlineJsonThreshold) return false;
  try { JSON.parse(text); return true; } catch { return false; }
}

const scriptTokens = new RegExp([
  /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/,
  /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60/,
  /\b(?<runtime>claude|reslope)\s*(?:\?\.|\.)\s*use\s*(?:\?\.)?\s*\(\s*(?<callQuote>["'])(?<capability>[\w-]+)\k<callQuote>\s*\)/,
  /\blocalStorage\s*\.\s*setItem\s*\(\s*(?<keyQuote>["'])(?<key>[\w.:-]{1,100})\k<keyQuote>\s*,\s*/,
  /\b(?<assignment>(?:const|let|var)\s+|(?:window|globalThis)\s*\.\s*)[$\w]+\s*=\s*(?=[{[])/,
].map(pattern => pattern.source).join("|"), "g");

const preferenceWord = /^(?:pref(?:erences?)?s?|theme|locale|language|layout|filters?|sort|tabs?|draft|collapsed|display|ui|cache|settings|view|selected|selection|columns?|page|pagination|zoom|sidebar|density|mode)$/;
const recordWord = /^(?:shared|reviews?|votes?|tasks?|records?|entries|todos?|items?|metrics|inventory|responses?|submissions?|transactions?|expenses?)$/;
const storageWords = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[_.: -]+/);

function inspectScript(source: string, signals: SourceSignals, inline: boolean) {
  let literalCandidates = 0;
  for (const match of source.matchAll(scriptTokens)) {
    const { runtime, capability, key, assignment } = match.groups!;
    if (runtime) {
      signals.dbCall ||= capability === "db";
    } else if (key) {
      const words = storageWords(key);
      const valueStart = match.index + match[0].length;
      const serialized = /^JSON\.stringify\s*\(\s*([\w$]+)/.exec(source.slice(valueStart, valueStart + 100))?.[1];
      const valueWords = serialized ? storageWords(serialized) : [];
      const preferences = [...words, ...valueWords].some(word => preferenceWord.test(word));
      signals.sharedLocalStorage ||= !preferences && [...words, ...valueWords].some(word => recordWord.test(word));
    } else if (inline && !signals.largeInlineJson && assignment && literalCandidates++ < 4) {
      const start = match.index + match[0].length;
      if (source.length - start < inlineJsonThreshold / 4) continue;
      const parts = /"(?:\\[\s\S]|[^"\\])*"|[{}[\]]/g;
      parts.lastIndex = start;
      let depth = 0;
      let part: RegExpExecArray | null;
      while ((part = parts.exec(source))) {
        if (part[0] === "{" || part[0] === "[") depth++;
        if ((part[0] === "}" || part[0] === "]") && --depth === 0) {
          signals.largeInlineJson = largeJson(source.slice(start, parts.lastIndex));
          break;
        }
      }
    }
  }
}

function inspectHtml(html: string, signals: SourceSignals) {
  const sources = new Set<string>();
  const stack: DefaultTreeAdapterTypes.ChildNode[] = [...parse(html).childNodes];
  while (stack.length) {
    const node = stack.pop()!;
    if (!("tagName" in node)) continue;
    if (node.tagName !== "script") {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
      continue;
    }
    const type = node.attrs.find(attr => attr.name === "type")?.value.trim().toLowerCase().split(";")[0];
    const src = node.attrs.find(attr => attr.name === "src")?.value;
    const text = node.childNodes.map(child => "value" in child ? child.value : "").join("");
    if (type === "application/json" && src === undefined) {
      signals.largeInlineJson ||= largeJson(text.trim());
    } else if (!type || /^(?:module|(?:text|application)\/(?:java|ecma)script)$/.test(type)) {
      if (src === undefined) inspectScript(text, signals, true);
      else if (sources.size < maxScripts && src) sources.add(src);
    }
  }
  return sources;
}

function scriptPath(src: string, entry: string, packaged: boolean) {
  src = src.trim();
  if (/^(?:[/\\]|[a-z][a-z0-9+.-]*:)/i.test(src)) return;
  const origin = "https://artifact.invalid";
  const directory = packaged ? entry.split("/").slice(0, -1).map(encodeURIComponent).join("/") : "";
  const url = new URL(src, origin + (directory ? "/" + directory : "") + "/");
  if (url.origin !== origin || !/\.(?:m?js)$/i.test(url.pathname)) return;
  return safeRelativePath(decodeURIComponent(url.pathname.slice(1)), packaged ? "package" : "website");
}

async function inspectSite(site: Site, version: Version, entry: string, signal: AbortSignal) {
  const storage = getStorage(version.packageMeta ? "package" : "website");
  const read = async (relpath: string, bytes: number) => {
    signal.throwIfAborted();
    const range = await storage.readRange(site.id, version.id, relpath, 0, bytes - 1);
    signal.throwIfAborted();
    return Buffer.from(range.bytes).toString("utf8");
  };
  const signals: SourceSignals = { largeInlineJson: false, sharedLocalStorage: false, dbCall: false };
  const sources = inspectHtml(await read(entry, htmlBytes), signals);
  for (const src of sources) {
    try {
      const file = scriptPath(src, entry, Boolean(version.packageMeta));
      if (file) inspectScript(await read(file, scriptBytes), signals, false);
    } catch { /* Missing or invalid script references do not suppress the other hints. */ }
  }
  return signals;
}

async function frequentReplacements(site: Site, version: Version) {
  const history = await listAudit(site.id, recentAuditLimit);
  const wholePage = (row: typeof history[number]) =>
    row.action === "edit" && (site.kind === "single" || row.method === "api");
  const target = history.findIndex(row => row.versionId === version.id && wholePage(row));
  if (target === -1) return false;
  const recent = history.slice(target).filter(row => row.createdAt >= version.createdAt - dayMs && wholePage(row));
  return recent.length >= 3;
}

async function publicationHints(site: Site, version: Version, signal: AbortSignal) {
  if (site.kind === "document" || (version.source !== "upload" && version.source !== "edit")) return [];
  const entry = version.packageMeta ? packageLandingPage(version.packageMeta) : version.entry;
  const [source, frequent] = await Promise.all([
    entry && /\.html?$/i.test(entry) ? inspectSite(site, version, entry, signal).catch(() => undefined) : undefined,
    frequentReplacements(site, version).catch(() => false),
  ]);
  const hints: DataNextStep[] = [];
  const { capabilities } = version;
  const names = Object.keys(capabilities);
  const runtimeNames = new Set<string>(dataRuntimeProtocol.capabilities);
  const nextForData = (code: string, message: string) => capabilities.db
    ? describeData(code, message + " Describe the current collections before refreshing them.", site.slug)
    : guide(code, message);
  if (source?.largeInlineJson) hints.push(nextForData("large_inline_json",
    "The page embeds over 200 KB of JSON. If these records change independently of the UI, use shared artifact data and seed the records separately."));
  if (source?.sharedLocalStorage) hints.push(nextForData("shared_local_storage",
    "This page appears to store shared records in localStorage. Preview storage can reset on reload and is local to a reader. Move shared records to artifact data and keep UI preferences local."));
  if (frequent) hints.push(nextForData("frequent_whole_page_updates",
    "This artifact has had at least three whole-page updates within 24 hours. If only the records are changing, keep the page and refresh its shared data with guarded writes."));
  if (source?.dbCall && !capabilities.db) hints.push(guide("missing_db_declaration",
    'The page calls use("db") but this version has no db declaration. Retain existing capabilities when adding db: {}, and check its read and write rules. Use window.reslope.use("db") and handle a null result.'));
  if (names.some(name => !runtimeNames.has(name))) {
    hints.push(guide("capability_unavailable",
      "Some declared capability names are unsupported by the hosted runtime and resolve to null. Feature-detect capabilities in the published reader and render a fallback when they are unavailable."));
  }
  return hints;
}

const deadlineMs = 500;

async function withinDeadline<R>(work: (signal: AbortSignal) => Promise<R>, fallback: R): Promise<R> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(controller.signal),
      new Promise<R>(resolve => {
        timeout = setTimeout(() => { controller.abort(); resolve(fallback); }, deadlineMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}

export async function publicationDataGuidance<T extends { slug?: unknown; versionId?: unknown; kind?: unknown }>(
  result: T, view?: { site: Site; version: Version },
): Promise<T & { dataNextSteps?: DataNextStep[]; liveNextSteps?: LiveNextSteps }> {
  if (typeof result.slug !== "string" || typeof result.versionId !== "string") return result;
  const { slug, versionId } = result;
  const document = result.kind === "document";
  let saved = view;
  if (!saved) {
    saved = await withinDeadline(async () => (await getSiteView(slug, versionId)) ?? undefined, undefined);
  }
  if (!saved) return result;
  const { site, version } = saved;
  const [hints, live] = await Promise.all([
    document ? [] : withinDeadline(signal => publicationHints(site, version, signal), [] as DataNextStep[]),
    withinDeadline(() => liveNextSteps(site, version), undefined),
  ]);
  return {
    ...result,
    ...(hints.length ? { dataNextSteps: hints } : {}),
    ...(live ? { liveNextSteps: live } : {}),
  };
}
