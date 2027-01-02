import { webViolations } from "./web-contracts.mjs";
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { previousNames } from "../../src/lib/sign-in/cookies.ts";

const root = process.cwd();
const owners = {
  "packages/sites": ["packages/contracts"],
  "apps/web": ["packages/artifact-host", "packages/client", "packages/contracts", "packages/ui"],
  "packages/artifact-host": ["packages/contracts", "packages/ui"],
  "packages/ui": ["packages/contracts"],
  "apps/api": ["packages/core", "packages/contracts"],
  "apps/desktop": ["packages/client", "packages/connections"],
  "apps/mobile": ["packages/artifact-host", "packages/client", "packages/connections", "packages/contracts", "packages/ui"],
  "packages/client": ["packages/contracts"],
  "packages/connections": [],
  "packages/core": ["packages/contracts"],
  "packages/contracts": [],
  cli: [],
};
/** The phone app draws its own screens, so it takes only the rules behind them from the web interface. */
const phoneParts = ["packages/ui/templates/model.ts", "packages/ui/comments/core", "packages/ui/upload/core"];
const roots = Object.keys(owners);
const { workspaces } = JSON.parse(readFileSync("package.json", "utf8"));
for (const file of globSync(workspaces.map(pattern => pattern + "/package.json"))) {
  assert.ok(roots.includes(dirname(file)), "Missing architecture rules for " + dirname(file));
}
const inside = (file, directory) => file === directory || file.startsWith(directory + "/");
/** Cores that receive storage, the database and the clients from their caller, with the few files they may import. */
const guarded = { "packages/sites/src": ["@reslope/contracts/hosted-sites", "@reslope/contracts/site-plugins", "quickjs-emscripten-core", "@jitl/quickjs-singlefile-mjs-release-sync", "liquidjs", "marked", "parse5", "sanitize-html", "zod"], "src/lib/publishing": [],
  "src/lib/hosted-sites": ["@reslope/contracts/site-operations", "@reslope/contracts/site-plugins", "@reslope/contracts/hosted-sites", "src/lib/metadata-model.ts", "src/lib/rbac-store.ts", "src/lib/sharing-sql.ts"], "src/lib/uploads": ["src/lib/errors.ts"], "src/lib/archives": ["src/lib/errors.ts", "node:buffer", "node:zlib"],
  "src/lib/data/personal.ts": ["@reslope/contracts/artifact-data-http", "@reslope/contracts/capabilities", "node:crypto"],
  "src/lib/data/actions.ts": ["@reslope/contracts/artifact-actions", "@reslope/contracts/artifact-data", "node:util"],
  "src/lib/template-library": ["@reslope/contracts/templates", "@reslope/contracts/capabilities", "src/lib/errors.ts", "zod"],
  "packages/ui/templates/model.ts": ["react", "@reslope/contracts/templates"],
  "src/lib/editing": ["src/lib/errors.ts"],
  "src/lib/reading": ["src/lib/errors.ts", "src/lib/retrieval/read.ts", "@reslope/contracts/retrieval", "@reslope/contracts/package-contract"],
  "src/lib/retrieval/read.ts": ["node:crypto"], "src/lib/retrieval/tokens.ts": ["src/lib/metadata-model.ts"],
  "src/lib/submission": ["src/lib/agent-preview.ts", "src/lib/archives/tree.ts", "src/lib/archives/zip.ts", "src/lib/documents/formats.ts", "src/lib/documents/pages.ts",
    "src/lib/errors.ts", "src/lib/storage/rules/paths.ts", "src/lib/types.ts"],
  "src/lib/packages": ["src/lib/archives/tree.ts", "src/lib/archives/zip.ts", "src/lib/errors.ts", "src/lib/metadata-model.ts", "src/lib/rbac-store.ts",
    "src/lib/viewing/package-directory.ts", "@reslope/contracts/package-contract", "@reslope/contracts/package-job"],
  "src/lib/errors.ts": [], "packages/contracts/src/portable": [],
  "packages/connections/src": [], "apps/desktop/src/rules.ts": ["@reslope/connections", "@reslope/contracts/launch"],
  "packages/contracts/src/instance-look.ts": ["./instance", "./look.mjs", "./brand-card", "./portable/mark"],
  "packages/contracts/src/icons.mjs": ["packages/contracts/src/identity.json", "./look.mjs"],
  "packages/contracts/src/look.mjs": ["packages/contracts/src/identity.json", "packages/contracts/src/browser-colors.json"],
  "packages/contracts/src/launch.ts": [],
  "apps/desktop/src/servers": ["@reslope/connections", "@reslope/connections/check"],
  "apps/desktop/src/agents": ["apps/desktop/src/store.ts", "node:fs/promises", "node:path"],
  "apps/desktop/src/command-line": ["node:child_process", "node:fs", "node:fs/promises", "node:path"],
  "apps/desktop/src/links": ["apps/desktop/src/store.ts", "node:crypto", "node:fs/promises", "node:path", "node:timers/promises", "fflate",
    "@reslope/connections/requests", "@reslope/contracts/i18n", "@reslope/contracts/upload-contract", "@reslope/ui/upload/core/files", "@reslope/ui/upload/core/problem", "@reslope/ui/upload/core/publish"],
  "apps/desktop/src/sign-in": ["@reslope/connections", "@reslope/connections/sign-in"],
  "src/lib/requests": ["src/lib/errors.ts", "src/lib/types.ts", "zod"],
  "src/lib/storage/rules": ["src/lib/errors.ts", "src/lib/types.ts"],
  "packages/contracts/src/catalog": ["packages/contracts/src/sharing-policy.ts", "packages/contracts/src/artifact-status.ts"],
  "src/lib/retrieval/extract": ["src/lib/archives/zip.ts", "@hyzyla/pdfium"],
  "src/lib/catalog": ["@reslope/contracts/folders", "@reslope/contracts/directory", "@reslope/contracts/tag-format",
    "@reslope/contracts/retrieval", "src/lib/errors.ts", "src/lib/listing-page.ts", "src/lib/directory-query.ts"],
  "src/lib/administration": ["src/lib/errors.ts"],
  "src/lib/organisations.ts": ["src/lib/errors.ts"],
  "src/lib/sign-in": ["src/lib/types.ts", "src/lib/delegation/scopes.ts"],
  "src/lib/delegation": ["src/lib/types.ts", "@reslope/contracts/mcp-tools"],
  "src/lib/access": ["src/lib/rbac.ts", "src/lib/types.ts", "src/lib/version-access.ts"],
  "src/lib/viewing": ["src/lib/server-tokens.generated.json", "src/lib/errors.ts", "src/lib/types.ts", "src/lib/storage/rules/paths.ts", "src/lib/storage/rules/objects.ts", "src/lib/archives/tree.ts", "src/lib/agent-preview.ts",
    "src/lib/artifact-data-runtime.ts", "src/lib/comment-bridge/index.ts", "src/lib/documents/pages.ts", "src/lib/package-directory-style.ts",
    "src/lib/preview-canvas.ts", "src/lib/preview-interaction.ts", "src/lib/preview-location.ts", "src/lib/raster-gallery.ts",
    "node:crypto", "node:path", "parse5", "@reslope/contracts/capabilities", "@reslope/contracts/i18n",
    "@reslope/contracts/package-contract", "@reslope/contracts/preview-navigation", "@reslope/contracts/raster-image"],
  "src/lib/documents": ["src/lib/server-tokens.generated.json", "src/lib/types.ts"],
  "packages/artifact-host/src/artifact-runtime": ["zod", "@reslope/contracts/artifact-data", "@reslope/contracts/artifact-data-http", "@reslope/contracts/artifact-data-runtime",
    "@reslope/contracts/discussions/contracts", "@reslope/contracts/discussions/preview-path"],
  "src/lib/live": ["node:events"],
  "packages/ui/shell/core": ["@reslope/contracts/i18n"],
  "packages/ui/feed/core": ["@reslope/contracts/directory", "@reslope/contracts/artifact-status", "@reslope/contracts/browser"],
  "src/lib/sharing": ["node:crypto", "@reslope/contracts/bulk-sharing", "@reslope/contracts/sharing-policy", "src/lib/crypto.ts", "src/lib/metadata-model.ts", "src/lib/rbac-store.ts", "src/lib/sharing-sql.ts", "src/lib/types.ts"],
  "packages/ui/comments/core": ["zod", "@reslope/contracts/discussions/contracts", "@reslope/contracts/discussions/mention-types", "@reslope/contracts/discussions/permissions"],
  "packages/ui/upload/core": ["@reslope/contracts/i18n", "@reslope/contracts/package-contract", "@reslope/contracts/package-job", "@reslope/contracts/upload-contract"],
  "apps/web/src/wearables/model.ts": ["sax"],
  "apps/web/src/data-view.ts": ["@reslope/contracts/artifact-data-http"],
  "apps/web/src/live-view.ts": ["@reslope/contracts/capabilities", "@reslope/contracts/i18n"],
  "apps/mobile/src/artifact-bridge.ts": ["zod", "apps/mobile/src/answer.ts", "apps/mobile/src/artifact-page.ts", "apps/mobile/src/web-address.ts", "@reslope/connections/requests",
    "@reslope/contracts/artifact-data", "@reslope/contracts/artifact-data-http", "@reslope/contracts/artifact-data-runtime", "@reslope/contracts/browser",
    "@reslope/contracts/discussions/contracts", "@reslope/contracts/discussions/preview-path"],
  "packages/ui/reader/version-feed.ts": [], "packages/ui/reader/viewer-return.ts": [],
  "src/lib/comments/permissions.ts": ["src/lib/rbac.ts", "@reslope/contracts/discussions/contracts", "@reslope/contracts/discussions/permissions"] };
const guardedCore = file => Object.keys(guarded).find(directory => inside(file, directory));
/** The database connection and its drivers, with the source files they may import. Each area's queries live in its own `db-<area>.ts`. */
const driverImports = ["src/lib/config.ts", "src/lib/db.ts", "src/lib/metadata-model.ts", "src/lib/rbac-store.ts", "src/lib/schema.ts", "src/lib/site-data-pointer.ts", "src/lib/upload-timing.ts"];
const connection = {
  "src/lib/db.ts": ["src/lib/config.ts", "src/lib/db-postgres.ts", "src/lib/db-sqlite.ts", "src/lib/deferred-work.ts", "src/lib/metadata-model.ts", "src/lib/rbac-store.ts", "src/lib/site-data-pointer.ts", "src/lib/upload-timing.ts"],
  "src/lib/db-postgres.ts": [...driverImports, "src/lib/db-postgres-pool.ts", "src/lib/schema-postgres.ts"],
  "src/lib/db-sqlite.ts": [...driverImports, "src/lib/schema-sqlite.ts"],
};
const workspace = file => roots.find(directory => inside(file, directory));
const packageRoots = new Map(roots.map(directory => [
  JSON.parse(readFileSync(resolve(directory, "package.json"), "utf8")).name, directory,
]));
// Receipts belong to the sharing access check and bind its database and request helpers.
const notificationReceipts = "src/lib/notifications/receipts.ts";
const notificationImports = ["src/lib/metadata-model.ts", "src/lib/rbac-store.ts", "src/lib/types.ts", "packages/contracts"];
const parsed = new Map();
function compilerOptions(file) {
  const path = ts.findConfigFile(dirname(file), ts.sys.fileExists);
  if (!path) return { moduleResolution: ts.ModuleResolutionKind.Bundler };
  if (!parsed.has(path)) {
    const config = ts.readConfigFile(path, ts.sys.readFile);
    if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
    parsed.set(path, ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(path)).options);
  }
  return parsed.get(path);
}

function violation(importer, specifier) {
  const from = workspace(importer);
  const server = inside(importer, "src");
  if (!/(^|\/)tests?\//.test(importer) && /(^|\/)tests?\//.test(specifier)) return "test dependency in production code";
  if (!from && !server) return;
  if (importer === "packages/contracts/src/skill-text.ts") return "skill text parsing must be dependency-free";
  if (importer === "packages/contracts/src/retrieval.ts") return "the retrieval contract must be dependency-free";
  const mcp = inside(importer, "src/lib/mcp");
  if (mcp && /^(pg|postgres|better-sqlite3|node:sqlite|@aws-sdk\/client-s3)(\/|$)/.test(specifier)) return "persistence driver in MCP";
  if (inside(importer, "src/lib/application") && specifier.startsWith("@modelcontextprotocol/")) return "MCP SDK in application operations";
  const retrieval = inside(importer, "src/lib/retrieval");
  const core = guardedCore(importer);
  if (retrieval && specifier.startsWith("@modelcontextprotocol/")) return "MCP dependency in retrieval core";
  if (inside(importer, "src/lib/discussions") && !/^(\.\/[\w-]+|@reslope\/contracts\/discussions\/[\w-]+|@\/lib\/comments\/permissions)$/.test(specifier)) return "import outside the discussion core allowlist";
  if (inside(importer, "src/lib/comment-bridge") && specifier !== "@/lib/server-tokens.generated.json" && !/^(\.\/[\w-]+|@reslope\/contracts\/discussions\/[\w-]+)$/.test(specifier)) return "import outside the comment bridge allowlist";
  if (/^(next|server-only|client-only)(\/|$)/.test(specifier)) return "Next runtime dependency";
  if (/^(hono|@hono\/[^/]+)(\/|$)/.test(specifier) && !inside(importer, "apps/api/src/http")) return "HTTP framework outside the API adapter";
  if ((from === "packages/core" || server) && /^(react|react-dom)(\/|$)/.test(specifier)) return "presentation dependency in server or core code";
  if (from !== "apps/api" && !server && /^(pg|postgres|better-sqlite3|node:sqlite|@aws-sdk\/client-s3)(\/|$)/.test(specifier)) return "persistence driver outside the API";
  if (["packages/artifact-host", "packages/contracts", "packages/client", "packages/ui"].includes(from) && specifier.startsWith("node:")) return "Node dependency in a portable package";

  const name = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
  const named = packageRoots.get(name);
  const absolute = resolve(importer);
  const resolved = ts.resolveModuleName(specifier, absolute, compilerOptions(absolute), ts.sys).resolvedModule?.resolvedFileName;
  let target = resolved && relative(root, existsSync(resolved) ? realpathSync(resolved) : resolved).split(sep).join("/");
  if (!target && specifier.startsWith(".")) target = relative(root, resolve(dirname(absolute), specifier)).split(sep).join("/");
  if (!target && specifier.startsWith("@/")) target = "src/" + specifier.slice(2);
  if (mcp && /^src\/lib\/(?:db|storage|sites|authz?|session|rbac|share|read-view|upload-session|package-jobs)(?:[./-]|$)/.test(target ?? "")) return "MCP must use application operations for access and persistence";
  if (inside(importer, "src/lib/application") && target && inside(target, "src/lib/mcp")) return "MCP adapter in application operations";
  if (core && ![target, specifier].some(name => guarded[core].includes(name)) && !(target && specifier.startsWith(".") && inside(target, core))) return `${core} takes its I/O from the caller`;
  if (target && inside(target, "src") && connection[importer] && !connection[importer].includes(target)) return "the database connection knows no area; its queries belong in db-<area>.ts";
  if (/^src\/lib\/db-(postgres|sqlite)\./.test(target ?? "") && importer !== "src/lib/db.ts" && !/(^|\/)tests?\//.test(importer)) return "only src/lib/db.ts opens a database";
  if (retrieval && /^src\/lib\/api-http(?:\/.*)?(?:\.[cm]?[jt]s)?$/.test(target ?? "")) return "HTTP helpers in retrieval core";
  const to = named ?? (target && workspace(target));
  if (inside(importer, "src/lib/notifications") && importer !== notificationReceipts) {
    const local = target && inside(target, "src/lib/notifications") && target !== notificationReceipts;
    if (!local && !notificationImports.includes(to ?? target)) return "import outside the notifications core allowlist";
  }
  if (server) {
    if (importer === "src/lib/standalone-page.ts" && /^\.\.\/\.\.\/packages\/ui\/design\/(tokens\.min|focus-card|button)\.css\?raw$/.test(specifier)) return;
    if (importer === "src/lib/site-rules.ts" && specifier === "@reslope/sites") return; // The one place where the server meets the module.
    if (to && to !== "packages/contracts" && to !== "packages/core") return `server application code cannot depend on ${to}`;
    if (to && !named) return "cross-workspace imports must use a package export";
    return;
  }
  if (importer === "apps/web/src/hosted-sites.ts" && specifier === "@reslope/sites") return;
  if (to === from) return;
  if (core === "apps/desktop/src/links" && guarded[core].includes(specifier)) return;
  // The shell shares only the language helpers and the I/O-free launch address parser with the other readers.
  if (from === "apps/desktop" && (specifier === "@reslope/contracts/i18n" || specifier === "@reslope/contracts/launch")) return;
  // And the generated colors of its window, which Electron has to know before a page has drawn.
  if (from === "apps/desktop" && specifier === "@reslope/ui/design/window-colors.json") return;
  if (from === "apps/mobile" && to === "packages/ui" && !phoneParts.some(part => target && inside(target, part))) return "the phone app takes only portable comment, template and upload logic from packages/ui";
  if (to && !owners[from].includes(to)) return `${from} cannot depend on ${to}`;
  if (to && !named) return "cross-workspace imports must use a package export";
  if (target && !to && !inside(target, "node_modules")) {
    if (from === "apps/api" && inside(target, "src/lib")) return; // Existing server services during migration.
    return `source outside workspace: ${target}`;
  }
  if ((specifier.startsWith("#") || specifier.startsWith("@/")) && !target) return "unresolved import alias";
}

const oldCookies = previousNames(false);
const cookieLiteral = new RegExp(`(?:${Object.values(oldCookies).join("|")})\\b`, "i");

function hiddenNames(file, source) {
  if (file !== "src/lib/sign-in/cookies.ts" && cookieLiteral.test(source)) {
    return [file + " must use the shared cookie names"];
  }
  return [];
}

function violations(file, source) {
  const problems = hiddenNames(file, source);
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (inside(file, "src/lib/storage/rules") && ts.isIdentifier(node) && node.text === "process") {
      problems.push(`${file} — storage settings come from the caller`);
    }
    if (guardedCore(file) && ts.isIdentifier(node) && /^(Request|Response|fetch)$/.test(node.text)) {
      problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.text} — HTTP in ${guardedCore(file)}`);
    }
    if ((inside(file, "src/lib/delegation") || inside(file, "src/lib/sign-in") || file === "src/lib/organisations.ts") && (
      (ts.isIdentifier(node) && /^(process|crypto)$/.test(node.text)) ||
      (ts.isPropertyAccessExpression(node) && /^(Date\.now|Math\.random)$/.test(node.getText(tree))) ||
      ((ts.isNewExpression(node) || ts.isCallExpression(node)) && node.expression.getText(tree) === "Date" && !node.arguments?.length)
    )) problems.push(file + " must receive time, settings and randomness from the caller");
    if (connection[file] && ts.isExportDeclaration(node)) {
      problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} the database connection re-exports nothing`);
    }
    let spec;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal;
    else if (ts.isExternalModuleReference(node)) spec = node.expression;
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
             ts.isIdentifier(node.expression) && node.expression.text === "require")) {
      spec = node.arguments[0];
      while (spec && (ts.isParenthesizedExpression(spec) || ts.isAsExpression(spec) || ts.isSatisfiesExpression(spec))) spec = spec.expression;
      // Build scripts and test fixtures load tools and examples by computed paths.
      const product = !/(^|\/)tests?\//.test(file) && (!file.startsWith("apps/") || file.split("/")[2] === "src");
      if (product && (!spec || !ts.isStringLiteralLike(spec))) {
        problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} — import and require need a literal address`);
      }
    }
    if (spec && ts.isStringLiteralLike(spec)) {
      const error = violation(file, spec.text);
      if (error) problems.push(`${file}:${tree.getLineAndCharacterOfPosition(spec.getStart()).line + 1} ${spec.text} — ${error}`);
    }
    if (inside(file, "src/lib/discussions") && ts.isIdentifier(node) && /^(Request|Response)$/.test(node.text)) {
      problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.text} — HTTP type in the discussion core`);
    }
    if (["src/lib/errors.ts", "src/lib/requests", "packages/contracts/src/portable", "packages/connections/src"].some(root => inside(file, root))
      && ts.isIdentifier(node) && /^(process|globalThis|window|document|localStorage|navigator)$/.test(node.text)) {
      problems.push(`${file} — pass the environment to the rules`);
    }
    const screenCore = ["packages/ui/shell/core", "packages/ui/feed/core", "packages/ui/comments/core", "packages/ui/upload/core"].find(directory => inside(file, directory));
    if (screenCore && ts.isIdentifier(node) && /^(window|document|globalThis|navigator|crypto|location|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|EventSource|setTimeout|setInterval|Date)$/.test(node.text)) {
      problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.text} — ${screenCore} receives the browser from its caller`);
    }
    if (inside(file, "packages/ui/upload/core") && ts.isIdentifier(node) && node.text === "FormData") {
      problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} FormData — the app builds the form`);
    }
    if (inside(file, "packages/artifact-host/src/artifact-runtime") && ts.isIdentifier(node) && /^(window|document|globalThis|navigator|location|crypto|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|EventSource|postMessage|MessagePort|HTMLIFrameElement)$/.test(node.text) &&
        !(node.text === "document" && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
      problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.text} — only the artifact host touches the frame, the browser and the network`);
    }
    if (inside(file, "src/lib/comment-bridge") && ts.isIdentifier(node) && /^(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|cookie|eval|Function|innerHTML|outerHTML|insertAdjacentHTML)$/.test(node.text)) {
      problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.text} — request, storage or markup access in the comment bridge`);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return problems;
}

for (const [file, source] of [
  ["packages/contracts/src/instance-look.ts", 'import "zod"'],
  ["src/lib/standalone-page.ts", 'import "../../packages/ui/runtime"'],
  ["src/lib/preview.ts", 'import "@reslope/ui/reader"'],
  ["src/lib/publication-service.ts", 'import("../../test/publication-fixtures")'],
  ["apps/api/src/probe.ts", 'import { putUserSiteRole } from "../../../test/site-role"'],
  ["apps/web/src/probe.ts", 'export * from "@/lib/storage"'],
  ["packages/sites/src/probe.ts", 'import "node:fs"'],
  ["apps/web/src/probe.ts", 'import "@reslope/sites"'],
  ["src/lib/sites.ts", 'import { readRules } from "@reslope/sites"'],
  ["src/lib/application/hosted-sites/probe.ts", 'import { serve } from "@reslope/sites"'],
  ["packages/sites/src/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["packages/core/src/probe.ts", 'import("hono")'],
  ["packages/core/src/probe.ts", 'import type { ReactNode } from "react"'],
  ["packages/client/src/probe.ts", 'require("../../../private-deployment/settings")'],
  ["packages/connections/src/probe.ts", 'import { readFile } from "node:fs/promises"'],
  ["packages/connections/src/probe.ts", 'import("react-native")'],
  ["packages/connections/src/probe.ts", 'export const store = localStorage'],
  ["apps/desktop/src/rules.ts", 'import { shell } from "electron"'],
  ["apps/desktop/src/servers/probe.ts", 'import { net } from "electron"'],
  ["apps/desktop/src/servers/probe.ts", 'export const read = (address: string) => fetch(address)'],
  ["apps/desktop/src/agents/probe.ts", 'import { net } from "electron"'],
  ["apps/desktop/src/command-line/probe.ts", 'import { app } from "electron"'],
  ["apps/desktop/src/agents/probe.ts", 'export const ask = (address: string) => fetch(address)'],
  ["apps/desktop/src/links/probe.ts", 'import { net } from "electron"'],
  ["apps/desktop/src/links/probe.ts", 'import { Button } from "@reslope/ui/design"'],
  ["apps/desktop/src/sign-in/probe.ts", 'import { shell } from "electron"'],
  ["apps/desktop/src/sign-in/probe.ts", 'import { createServer } from "node:http"'],
  ["apps/desktop/src/probe.ts", 'import { API_VERSION } from "@reslope/contracts/api-paths"'],
  ["apps/desktop/src/probe.ts", 'import { Button } from "@reslope/ui/design"'],
  ["apps/web/src/probe.ts", 'import type X from "../../../packages/core/src/domain"'],
  ["packages/contracts/src/icons.mjs", 'import "sharp"'],
  ["packages/contracts/src/look.mjs", 'import "zod"'],
  ["packages/contracts/src/portable/probe.ts", 'export * from "zod"'],
  ["packages/contracts/src/portable/probe.ts", 'export const raw = window.location'],
  ["src/lib/errors.ts", 'import "./auth"'],
  ["src/lib/requests/probe.ts", 'import { config } from "../config"'],
  ["src/lib/requests/probe.ts", 'import("../api-http")'],
  ["src/lib/requests/probe.ts", 'export const read = (r: Request) => r.url'],
  ["src/lib/requests/probe.ts", 'export const host = process.env.HOST'],
  ["src/lib/template-library/probe.ts", 'import "@/lib/db"'],
  ["src/lib/template-library/probe.ts", 'import "@/lib/api-http"'],
  ["packages/ui/templates/model.ts", 'import "react-dom"'],
  ["apps/mobile/src/probe.ts", 'import(("@reslope/ui/comments/presentation"))'],
  ["apps/mobile/src/probe.ts", 'require("@reslope/ui/runtime" as string)'],
  ["apps/mobile/src/probe.ts", 'import(("@reslope/ui/runtime" satisfies string))'],
  ["apps/mobile/src/probe.ts", 'import(address)'],
  ["apps/mobile/src/probe.ts", 'require(address)'],
  ["apps/mobile/src/probe.ts", 'import "@reslope/ui/runtime"'],
  ["src/lib/retrieval/probe.ts", 'import "../api-http/body"'],
  ["packages/contracts/src/catalog/probe.ts", 'import { z } from "zod"'],
  ["src/lib/retrieval/extract/probe.ts", 'import { getStorage } from "@/lib/storage"'],
  ["src/lib/retrieval/extract/probe.ts", 'import("node:fs")'],
  ["src/lib/catalog/probe.ts", 'import { rbacQuery } from "../db"'],
  ["src/lib/catalog/probe.ts", 'import("@/lib/session")'],
  ["src/lib/catalog/probe.ts", 'export * from "@/lib/storage"'],
  ["src/lib/catalog/probe.ts", 'export type Input = Request'],
  ["src/lib/catalog/probe.ts", 'export const load = () => fetch("/api/v1/search")'],
  ["src/lib/publishing/operations.ts", 'import { rbacTransaction } from "@/lib/db"'],
  ["src/lib/publishing/operations.ts", 'export const read = (request: Request) => request.headers'],
  ["src/lib/editing/probe.ts", 'import { getPublisher } from "@/lib/storage"'],
  ["src/lib/editing/probe.ts", 'import("@/lib/authorized-commit")'],
  ["src/lib/reading/probe.ts", 'import { getStorage } from "../storage"'],
  ["src/lib/reading/probe.ts", 'import { resolveSession } from "@/lib/session"'],
  ["src/lib/reading/probe.ts", 'export const answer = () => new Response()'],
  ["src/lib/retrieval/tokens.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/directory.ts", 'import { accessFromAudience } from "@reslope/ui/feed/card-access"'],
  ["src/lib/mcp/probe.ts", 'import("../../../apps/web/src/reader")'],
  ["src/lib/mcp/probe.ts", 'import { getStorage } from "@/lib/storage"'],
  ["src/lib/mcp/probe.ts", 'export * from "../db.js"'],
  ["src/lib/mcp/probe.ts", 'import("@/lib/authz")'],
  ["src/lib/mcp/probe.ts", 'require("pg")'],
  ["src/lib/application/probe.ts", 'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"'],
  ["src/lib/application/probe.ts", 'import("../mcp/files")'],
  ["src/lib/application/probe.ts", 'import { useState } from "react"'],
  ["src/lib/administration/probe.ts", 'import { json } from "@/lib/api-http"'],
  ["src/lib/administration/probe.ts", 'export * from "../db.js"'],
  ["src/lib/data/personal.ts", 'import { getDataStore } from "./store"'],
  ["src/lib/data/actions.ts", 'import { getDataStore } from "./store"'],
  ["src/lib/retrieval/probe.ts", 'import { useState } from "react"'],
  ["src/lib/retrieval/probe.ts", 'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"'],
  ["src/lib/retrieval/probe.ts", 'import("hono")'],
  ["src/lib/retrieval/probe.ts", 'import { json } from "@/lib/api-http"'],
  ["src/lib/retrieval/probe.ts", 'export * from "../api-http.js"'],
  ["src/lib/retrieval/probe.ts", 'export * from "@reslope/ui/feed/card-access"'],
  ["src/lib/db.ts", 'import { getSite } from "@/lib/db-sites"'],
  ["src/lib/db.ts", 'import type { upsertUser } from "./db-accounts"'],
  ["src/lib/db.ts", 'export { toSite } from "@/lib/metadata-model"'],
  ["src/lib/db-postgres.ts", 'import { createShare } from "@/lib/db-shares"'],
  ["src/lib/db-sqlite.ts", 'import("./db-folders")'],
  ["src/lib/db-sites.ts", 'import { PostgresStore } from "@/lib/db-postgres"'],
  ["src/lib/admin.ts", 'import { SqliteStore } from "./db-sqlite"'],
  ["src/lib/organisations.ts", 'import { rbacQuery } from "./db"'],
  ["src/lib/organisations.ts", 'import { changes } from "@/lib/db-organisations"'],
  ["src/lib/organisations.ts", 'import("./admin")'],
  ["src/lib/organisations.ts", 'const time = Date.now()'],
  ["src/lib/organisations.ts", 'const id = crypto.randomUUID()'],
  ["src/lib/organisations.ts", 'function handle(r: Request) { return r.url }'],
  ["src/lib/organisations.ts", 'Response.json({})'],
  ["src/lib/organisations.ts", 'fetch("/api/v1/tenants")'],
  ["src/lib/sign-in/check.ts", 'import { getSession } from "../db-accounts"'],
  ["src/lib/sign-in/check.ts", 'import { config } from "@/lib/config"'],
  ["src/lib/sign-in/check.ts", 'import("@/lib/session")'],
  ["src/lib/sign-in/check.ts", 'import { jwtVerify } from "jose"'],
  ["src/lib/sign-in/check.ts", 'import { randomBytes } from "node:crypto"'],
  ["src/lib/sign-in/check.ts", 'const now = Date.now()'],
  ["src/lib/sign-in/check.ts", 'const client = (req: Request) => req.headers'],
  ["src/lib/sign-in/check.ts", 'Response.json({})'],
  ["src/lib/sign-in/check.ts", 'fetch("https://example.test")'],
  ["src/lib/delegation/check.ts", 'import { getOauthToken } from "@/lib/db-accounts"'],
  ["src/lib/delegation/check.ts", 'import { randomBytes } from "node:crypto"'],
  ["src/lib/delegation/check.ts", 'import { config } from "../config"'],
  ["src/lib/delegation/check.ts", 'import("@/lib/session")'],
  ["src/lib/delegation/check.ts", 'export const read = (r: Request) => r.url'],
  ["src/lib/delegation/check.ts", 'export const send = () => Response.json({})'],
  ["src/lib/delegation/check.ts", 'const now = Date.now()'],
  ["src/lib/delegation/check.ts", 'const today = new Date()'],
  ["src/lib/delegation/check.ts", 'const nonce = crypto.randomUUID()'],
  ["src/lib/delegation/check.ts", 'const code = Math.random()'],
  ["src/lib/delegation/check.ts", 'const issuer = process.env.ISSUER'],
  ["src/lib/delegation/check.ts", 'fetch("https://example.test")'],
  ["src/lib/storage/rules/probe.ts", 'export const root = process.env.RESLOPE_DATA_DIR'],
  ["src/lib/storage/rules/probe.ts", 'import { config } from "@/lib/config"'],
  ["src/lib/storage/rules/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/storage/rules/probe.ts", 'import { readFile } from "node:fs/promises"'],
  ["src/lib/storage/rules/probe.ts", 'import("@aws-sdk/client-s3")'],
  ["src/lib/storage/rules/probe.ts", 'export * from "../disk"'],
  ["src/lib/storage/rules/probe.ts", 'import { getStorage } from "@/lib/storage"'],
  ["src/lib/storage/rules/probe.ts", 'export const load = () => fetch("https://example.test")'],
  ["src/lib/access/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/access/probe.ts", 'import { requestShareAccess } from "../share"'],
  ["src/lib/access/probe.ts", 'import("@/lib/session")'],
  ["src/lib/access/permissions.ts", 'import { resolveViewer } from "../authz"'],
  ["src/lib/access/membership.ts", 'import { memberRole } from "../rbac-access"'],
  ["src/lib/access/probe.ts", 'import { createHmac } from "node:crypto"'],
  ["src/lib/access/probe.ts", 'import pg from "pg"'],
  ["src/lib/access/probe.ts", 'export type Facts = { request: Request }'],
  ["src/lib/viewing/probe.ts", 'import { getVersion } from "@/lib/db-sites"'],
  ["src/lib/viewing/probe.ts", 'import { getStorage } from "../storage"'],
  ["src/lib/viewing/probe.ts", 'import { config } from "@/lib/config"'],
  ["src/lib/viewing/probe.ts", 'import("@/lib/preview-access")'],
  ["src/lib/viewing/probe.ts", 'import { readFile } from "node:fs/promises"'],
  ["src/lib/viewing/probe.ts", 'export const read = (request: Request) => request.url'],
  ["src/lib/viewing/probe.ts", 'export const reply = () => new Response()'],
  ["src/lib/documents/probe.ts", 'import { config } from "@/lib/config"'],
  ["src/lib/documents/probe.ts", 'import { getStorage } from "../storage"'],
  ["src/lib/documents/probe.ts", 'import("@/lib/app-path")'],
  ["src/lib/documents/probe.ts", 'export const convert = (url: string) => fetch(url)'],
  ["src/lib/live/probe.ts", 'import pg from "pg"'],
  ["packages/artifact-host/src/artifact-runtime/probe.ts", 'import { downloadBlobFile } from "@reslope/ui/reader/download"'],
  ["packages/artifact-host/src/artifact-runtime/probe.ts", 'import { bindArtifactHost } from "../artifact-host"'],
  ["packages/artifact-host/src/artifact-runtime/probe.ts", 'export const load = () => fetch("/api/v1/artifacts")'],
  ["packages/artifact-host/src/artifact-runtime/probe.ts", 'export const reply = (port, message) => port.postMessage(message)'],
  ["packages/artifact-host/src/artifact-runtime/probe.ts", 'export const title = () => document.title'],
  ["packages/artifact-host/src/probe.ts", 'import { readFile } from "node:fs/promises"'],
  ["src/lib/live/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/live/probe.ts", 'import { canReadSite } from "../share"'],
  ["src/lib/live/probe.ts", 'export const open = () => new Response()'],
  ["src/lib/sharing/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/sharing/probe.ts", 'import { resolveSession } from "../session"'],
  ["src/lib/sharing/probe.ts", 'import("@/lib/authz")'],
  ["src/lib/sharing/probe.ts", 'import { config } from "@/lib/config"'],
  ["src/lib/sharing/probe.ts", 'export * from "@/lib/api-http"'],
  ["src/lib/sharing/probe.ts", 'import { setMainLink } from "@/lib/main-link"'],
  ["src/lib/sharing/probe.ts", 'import { isGuestUser } from "@/lib/guest"'],
  ["src/lib/sharing/probe.ts", 'import { policy } from "@/lib/settings"'],
  ["src/lib/sharing/probe.ts", 'import { requirePermission } from "@/lib/authz"'],
  ["src/lib/sharing/probe.ts", 'import { rbacTransaction } from "@/lib/db"'],
  ["src/lib/sharing/probe.ts", 'import { sharingPolicySchema } from "@/lib/application/sharing-input"'],
  ["src/lib/sharing/probe.ts", 'export type Change = { request: Request }'],
  ["src/lib/notifications/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/notifications/probe.ts", 'import pg from "pg"'],
  ["src/lib/notifications/probe.ts", 'import { json } from "@/lib/api-http"'],
  ["src/lib/notifications/probe.ts", 'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"'],
  ["src/lib/notifications/probe.ts", 'import { resolveSession } from "../session"'],
  ["src/lib/notifications/probe.ts", 'import("@/lib/comments/access")'],
  ["src/lib/notifications/probe.ts", 'export * from "./receipts"'],
  ["src/lib/hosted-sites/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/hosted-sites/probe.ts", 'import { resolveSession } from "../session"'],
  ["src/lib/hosted-sites/probe.ts", 'export type Input = { request: Request }'],
  ["src/lib/publishing/probe.ts", 'import { json } from "@/lib/api-http"'],
  ["src/lib/publishing/probe.ts", 'export * from "../db.js"'],
  ["src/lib/publishing/probe.ts", 'import type { Storage } from "@/lib/storage"'],
  ["src/lib/publishing/probe.ts", 'import pg from "pg"'],
  ["src/lib/publishing/probe.ts", 'export type Input = { request: Request }'],
  ["src/lib/publishing/probe.ts", 'import { readFile } from "node:fs/promises"'],
  ["src/lib/publishing/probe.ts", 'import("@modelcontextprotocol/sdk/server/mcp.js")'],
  ["src/lib/discussions/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/discussions/probe.ts", 'import type { RbacQuery } from "../rbac-store"'],
  ["src/lib/discussions/probe.ts", 'import { Pool } from "pg"'],
  ["src/lib/discussions/probe.ts", 'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"'],
  ["src/lib/discussions/probe.ts", 'import("@/lib/api-http")'],
  ["src/lib/discussions/probe.ts", 'export * from "@/lib/comments/viewer"'],
  ["src/lib/discussions/probe.ts", 'import { recordReply } from "@/lib/notifications/events"'],
  ["src/lib/discussions/probe.ts", 'export const read = (request: Request) => request.url'],
  ["src/lib/discussions/evidence.ts", 'import { getStorage } from "@/lib/storage"'],
  ["src/lib/discussions/evidence.ts", 'import("@hyzyla/pdfium")'],
  ["src/lib/discussions/images.ts", 'import sharp from "sharp"'],
  ["src/lib/discussions/mentions.ts", 'import { resolveCommentRecipientAccess } from "@/lib/comments/access"'],
  ["src/lib/comments/permissions.ts", 'import { resolveCommentAccess } from "./access"'],
  ["src/lib/comments/permissions.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/comments/permissions.ts", 'export const allowed = (request: Request) => Boolean(request)'],
  ["src/lib/archives/probe.ts", 'import { spawn } from "node:child_process"'],
  ["src/lib/archives/probe.ts", 'import { writeFile } from "node:fs/promises"'],
  ["src/lib/archives/probe.ts", 'import { getStorage } from "../storage"'],
  ["src/lib/archives/probe.ts", 'import { limits } from "@/lib/config"'],
  ["src/lib/archives/probe.ts", 'export const load = () => fetch("https://example.test")'],
  ["src/lib/uploads/probe.ts", 'import { getVersion } from "@/lib/db"'],
  ["src/lib/uploads/probe.ts", 'export * from "../storage.js"'],
  ["src/lib/uploads/probe.ts", 'import type { UploadSession } from "@/lib/upload-session"'],
  ["src/lib/uploads/probe.ts", 'import { AsyncLocalStorage } from "node:async_hooks"'],
  ["src/lib/uploads/probe.ts", 'import { publish } from "../publishing"'],
  ["src/lib/uploads/probe.ts", 'export const reply = () => new Response()'],
  ["src/lib/uploads/quota.ts", 'import { policy } from "@/lib/settings"'],
  ["src/lib/uploads/orphans.ts", 'import { getCleanup } from "../storage"'],
  ["src/lib/submission/probe.ts", 'import { limits } from "@/lib/config"'],
  ["src/lib/submission/probe.ts", 'import { appBasePath } from "../app-path"'],
  ["src/lib/submission/probe.ts", 'import("@/lib/storage")'],
  ["src/lib/submission/probe.ts", 'export const load = (url: string) => fetch(url)'],
  ["src/lib/packages/probe.ts", 'import { rbacQuery } from "@/lib/db"'],
  ["src/lib/packages/probe.ts", 'import { getUploads } from "../storage"'],
  ["src/lib/packages/probe.ts", 'import { spawn } from "node:child_process"'],
  ["src/lib/packages/probe.ts", 'import("@/lib/session")'],
  ["src/lib/packages/probe.ts", 'export const url = (request: Request) => request.url'],
  ["src/lib/comment-bridge/probe.ts", 'import { getSiteBySlug } from "@/lib/db"'],
  ["src/lib/comment-bridge/probe.ts", 'import type { CommentThread } from "../discussions/model"'],
  ["src/lib/comment-bridge/probe.ts", 'export const send = (url: string) => fetch(url)'],
  ["src/lib/comment-bridge/probe.ts", 'export const fill = (element: Element, html: string) => { element.innerHTML = html }'],
  ["packages/ui/comments/core/probe.ts", 'import { useState } from "react"'],
  ["packages/ui/comments/core/probe.ts", 'import type { ReactNode } from "react"'],
  ["packages/ui/comments/core/probe.ts", 'import { commentRequest } from "../comment-client"'],
  ["packages/ui/comments/core/probe.ts", 'import { Button } from "../../design"'],
  ["packages/ui/comments/core/probe.ts", 'import { uploadImage } from "../upload-image"'],
  ["packages/ui/comments/core/probe.ts", 'import type { ReaderVersion } from "@reslope/contracts/browser"'],
  ["packages/ui/comments/core/probe.ts", 'export const read = (url: string) => fetch(url)'],
  ["packages/ui/comments/core/probe.ts", 'export const saved = (key: string) => sessionStorage.getItem(key)'],
  ["packages/ui/comments/core/probe.ts", 'export const hidden = () => document.hidden'],
  ["packages/ui/comments/core/probe.ts", 'export const leaving = (save: () => void) => window.addEventListener("pagehide", save)'],
  ["packages/ui/comments/core/probe.ts", 'export const now = () => Date.now()'],
  ["packages/ui/comments/core/probe.ts", 'export const later = (run: () => void) => setTimeout(run, 10)'],
  ["packages/ui/shell/core/probe.ts", 'import { useId } from "react"'],
  ["packages/ui/shell/core/probe.ts", 'export * from "../../local-store"'],
  ["packages/ui/shell/core/probe.ts", 'import("../actions")'],
  ["packages/ui/shell/core/probe.ts", 'export const random = crypto.randomUUID()'],
  ["packages/ui/shell/core/probe.ts", 'export const now = Date.now()'],
  ["packages/ui/shell/core/probe.ts", 'export const width = window.innerWidth'],
  ["packages/ui/shell/core/probe.ts", 'export const send = fetch'],
  ["packages/ui/feed/core/probe.ts", 'import { useState } from "react"'],
  ["packages/ui/feed/core/probe.ts", 'import("../recent-store")'],
  ["packages/ui/feed/core/probe.ts", 'export * from "../../runtime"'],
  ["packages/ui/feed/core/probe.ts", 'export const visit = () => localStorage.getItem("history")'],
  ["packages/ui/feed/core/probe.ts", 'export const age = Date.now()'],
  ["packages/ui/feed/core/probe.ts", 'export const query = () => fetch("/api/v1/artifacts")'],
  ["packages/ui/feed/core/probe.ts", 'export const later = setTimeout'],
  ["packages/ui/upload/core/probe.ts", 'import { useState } from "react"'],
  ["packages/ui/upload/core/probe.ts", 'import { openArtifact } from "../../shell/actions"'],
  ["packages/ui/upload/core/probe.ts", 'import { uploadBrowser } from "../browser-uploads"'],
  ["packages/ui/upload/core/probe.ts", 'import type { Site } from "@reslope/contracts/directory"'],
  ["packages/ui/upload/core/probe.ts", 'export const open = () => fetch("/api/v1/uploads")'],
  ["packages/ui/upload/core/probe.ts", 'export const saved = (key: string) => localStorage.getItem(key)'],
  ["packages/ui/upload/core/probe.ts", 'export const go = (slug: string) => { location.pathname = slug }'],
  ["packages/ui/upload/core/probe.ts", 'export const later = (run: () => void) => setTimeout(run, 10)'],
  ["packages/ui/upload/core/probe.ts", 'export const form = () => new FormData()'],
  ["apps/web/src/wearables/model.ts", 'import { Button } from "@reslope/ui/design"'],
  ["apps/web/src/data-view.ts", 'import { Button } from "@reslope/ui/design"'],
  ["apps/web/src/data-view.ts", 'export const read = (url: string) => fetch(url)'],
  ["apps/web/src/live-view.ts", 'import { useUi } from "@reslope/ui/runtime"'],
  ["apps/web/src/live-view.ts", 'export const send = (key: string) => fetch("/api", { body: key })'],
  ["apps/mobile/src/artifact-bridge.ts", 'import { fetchFor } from "@/accounts"'],
  ["apps/mobile/src/artifact-bridge.ts", 'import { useState } from "react"'],
  ["apps/mobile/src/artifact-bridge.ts", 'export const read = (address: string) => fetch(address)'],
  ["apps/mobile/src/probe.ts", 'import { Button } from "@reslope/ui/design"'],
  ["apps/mobile/src/probe.ts", 'import type { ThreadView } from "@reslope/ui/comments/thread-view"'],
  ["apps/mobile/src/probe.ts", 'import("@reslope/ui/comments/comment-client")'],
  ["apps/mobile/src/probe.ts", 'export * from "@reslope/ui/comments/core/unknown"'],
  ["apps/mobile/src/probe.ts", 'import { createDiscussionFeed } from "../../../packages/ui/comments/core/feed"'],
  ["apps/mobile/test/probe.tsx", 'import "../../../packages/ui/runtime"'],
  ["packages/ui/reader/version-feed.ts", 'import { useEffect } from "react"'],
  ["packages/ui/reader/viewer-return.ts", 'import { useUi } from "../runtime"'],
  ["packages/contracts/src/skill-text.ts", 'import { readFileSync } from "node:fs"'],
  ["packages/contracts/src/skill-text.ts", 'export * from "./install-commands"'],
  ["packages/contracts/src/retrieval.ts", 'import type { UploadLimits } from "./upload-contract"'],
  ["src/lib/probe.ts", `const name = "__Host-${oldCookies.session}"`],
  ["cli/src/probe.ts", `const cookie = "${oldCookies.anonymous}"`],
  ["src/lib/probe.ts", `const preference = "${oldCookies.retry}"`],
  ["cli/src/probe.ts", 'import type { Site } from "../../src/lib/types"'],
  ["cli/src/probe.ts", 'import { Whatever } from "@reslope/contracts/browser"'],
]) assert.equal(violations(file, source).length, 1, `Guard did not reject ${source}`);
for (const core of ["comments/core/feed", "comments/core/format", "upload/core/publish"]) {
  assert.deepEqual(violations("apps/mobile/src/probe.ts", `import "@reslope/ui/${core}"`), [], `Guard rejected ${core}`);
}

const problems = [];
for (const file of globSync("packages/contracts/routes/*.json")) {
  problems.push(...hiddenNames(file, readFileSync(file, "utf8")));
}
for (const directory of [...roots, "src"]) {
  for (const file of ts.sys.readDirectory(directory, [".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".cts", ".cjs"], ["**/node_modules/**", "**/dist/**", "**/build/**", "**/.react-router/**"])) {
    const source = readFileSync(file, "utf8");
    problems.push(...violations(file, source));
    if (/^(apps\/web|packages\/client)\/(src\/|server\.mjs)/.test(file)) {
      problems.push(...webViolations(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)));
    }
  }
}
if (problems.length) {
  for (const problem of problems) console.error("::error file=" + problem.split(/[: ]/)[0] + ",title=Architecture::" + problem);
  process.exitCode = 1;
}
