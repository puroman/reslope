import { webExemption } from "../web-exemption.mjs";
import { readFileSync } from "node:fs";
import ts from "typescript";
import document from "./openapi.mjs";
import { operations, validExemption } from "../check-agent-parity.mjs";

const normalize = path => path.replace(/\{[^}]+\}|:[\w]+/g, "{}");
const contracts = operations("", document.paths);
const screens = ["/", ...Array.from(readFileSync("apps/web/src/routes.tsx", "utf8").matchAll(/path: "([^"]+)"/g), m => normalize(m[1].replace(/\/\*$/, "")))];
const artifact = "/api/v1/artifacts/{}";
// Delegating transports. Validate their callers, or the constrained destination for server-issued addresses.
const delegates = new Map([
  ["apps/web/src/launch-copy.ts:fetch:preview.url", ["GET /api/preview/{}"]],
  ["apps/web/src/card-image-proxy.ts:fetch:apiBaseUrl + localPath", ["GET /s/{}/og-image.png", "GET /v/{}/og-image.png"]],
  ["apps/web/src/raster-gallery.ts:fetch:endpoint", ["GET /api/preview/{}"]],
  ["apps/web/src/use-preview-arrival.ts:fetch:src", ["GET /api/preview/{}"]],
  ["apps/web/src/desktop/passcode-submit.ts:fetch:action", ["POST " + artifact + "/main-sharing/unlock", "POST /api/v1/shares/{}/unlock"]],
]);

// These values carry router state, approved redirects or client-generated reader links.
// Keep them scoped to the component that owns the destination.
const navigationValues = {
  "page-loader.ts": ["authorization.location", "publicAddress"],
  "collection.tsx": ["next"],
  "feed-filters.tsx": ["artifactReferenceHref(slug, status)"],
  "feed-item-actions.tsx": ["href"],
  "feed-results.tsx": ["history?.href ?? artifactReferenceHref(slug, item.status)"],
  "inbox-artifact.tsx": ["href"],
  "inbox-page.tsx": ["target(current)", "target(current!)"],
  "live-connector.tsx": ["page"],
  "open-in-app.tsx": ['appLink(location.origin + path("/s/" + encodeURIComponent(slug)), location, version, account)'],
  "reader.tsx": ["href", "backHref.slice(basePath.length)", "({ id }) => versionHref(id)", "route", "wayOut.href", "versionHref(selectedVersion)", "listing"],
  "router-link.tsx": ["href"],
  "routes.tsx": ["meRedirectTarget(new URL(request.url).searchParams)"],
  "shell.tsx": ["lastListing(basePath)", "path(pathname + search)"],
  "shortcut-editor.tsx": ['address + "#install"'],
  "desktop/main.tsx": ["link.href"],
  "desktop/open-in-browser.tsx": ["path(href)"],
};

function matches(pattern, path) {
  const parts = path.split("/");
  const expected = normalize(pattern).split("/");
  return expected.length === parts.length && expected.every((part, i) => part === parts[i] || (part === "{}" && !!parts[i]));
}

export function webViolations(tree, today = new Date().toISOString().slice(0, 10)) {
  const file = tree.fileName, problems = [], values = new Map();
  const client = file.startsWith("packages/client/src/");
  const templates = file === "packages/client/src/templates.ts";
  const copy = file === "apps/web/src/launch-copy.ts";
  const wearable = file === "apps/web/src/wearables/connection.ts";
  const viewerRequests = new Set();
  const text = node => node?.getText(tree) ?? "";
  function fail(node, reason) {
    problems.push(file + ":" + (tree.getLineAndCharacterOfPosition(node.getStart()).line + 1) + " " + reason);
  }
  function resolve(node, depth = 0) {
    if (!node || depth > 10) return "{}";
    const part = child => resolve(child, depth + 1);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node)) {
      if (node.text === "TEMPLATES_MARK" || (file.endsWith("/agent-page.tsx") && node.text === "place")) return "#";
      if (file.includes("/desktop/") && node.text === "search") return "?";
      return part(values.get(node.text));
    }
    if (ts.isConditionalExpression(node) && [node.whenTrue, node.whenFalse].every(branch => /^(?:[?&#]|$)/.test(part(branch)))) return "";
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return part(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return part(node.left) + part(node.right);
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(s => part(s.expression) + s.literal.text).join("");
    if (ts.isNewExpression(node) && text(node.expression) === "URL") return part(node.arguments?.[0]);
    if (ts.isCallExpression(node)) {
      const name = text(node.expression);
      if (name === "mountedPath") return part(node.arguments[1]);
      if (["path", "currentApiPath"].includes(name)) return part(node.arguments[0]);
      if (name === "loginPath") return "/api/auth/login";
      if (name === "ticketPath") return artifact + "/launch";
      if (name === "lookupPath") return "/api/v1/launch/{}/{}";
    }
    return "{}";
  }
  function check(node, method, raw, navigation = false) {
    let path = raw.split(/[?#]/)[0].replace(/^\{\}(?=\/)/, "");
    if (client && !path.startsWith("/")) path = "/" + path;
    if (navigation && (!path || /^(https?:|mailto:)/.test(path) || screens.some(screen => matches(screen, path)))) return;
    if (contracts.some(op => op.method === method && matches(op.path, path))) return;
    if (validExemption(webExemption, today) && webExemption.routes.some(route => matches(route, method + " " + path))) return;
    fail(node, "No contract for " + method + " " + path);
  }
  // The mobile helper returns a custom app URL or null. Only trust its
  // lazy state binding while every use of the setter simply clears it.
  function mobileLink(node) {
    if (file !== "apps/web/src/open-in-app.tsx" || !ts.isIdentifier(node)) return false;
    const owner = ts.findAncestor(node, ts.isFunctionDeclaration);
    if (!owner?.body || !tree.statements.some(statement => ts.isImportDeclaration(statement) &&
        statement.moduleSpecifier.text === "./mobile-handoff" &&
        statement.importClause?.namedBindings?.elements?.some(item => !item.propertyName && item.name.text === "mobileHandoff"))) return false;
    for (const statement of owner.body.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (!(statement.declarationList.flags & ts.NodeFlags.Const) || !ts.isArrayBindingPattern(name) || name.elements[0]?.name?.text !== node.text ||
            !initializer || !ts.isCallExpression(initializer) || text(initializer.expression) !== "useState") continue;
        const init = initializer.arguments[0], setter = name.elements[1]?.name;
        if (!setter || !init || !ts.isArrowFunction(init) || !ts.isCallExpression(init.body) ||
            text(init.body.expression) !== "mobileHandoff") return false;
        function unsafeUse(child) {
          if ((ts.isVariableDeclaration(child) || ts.isParameter(child)) &&
              [node.text, "mobileHandoff"].includes(child.name?.text)) return true;
          if (ts.isIdentifier(child) && child !== setter && child.text === setter.text) {
            const call = child.parent;
            return !ts.isCallExpression(call) || call.expression !== child || call.arguments.length !== 1 ||
              call.arguments[0].kind !== ts.SyntaxKind.NullKeyword;
          }
          return ts.forEachChild(child, unsafeUse);
        }
        return !unsafeUse(owner.body);
      }
    }
    return false;
  }
  function target(node, method, navigation = false) {
    if (navigation && mobileLink(node)) return;
    // A query-only suffix cannot change the destination. Check both arms
    // of a conditional reader URL independently against the router.
    if (navigation && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
        ts.isIdentifier(node.left) && resolve(node.right) === "") {
      const base = values.get(node.left.text);
      if (base && ts.isConditionalExpression(base)) return target(base, method, true);
    }
    if (ts.isConditionalExpression(node)) {
      target(node.whenTrue, method, navigation);
      target(node.whenFalse, method, navigation);
      return;
    }
    if (navigation && ts.isObjectLiteralExpression(node)) {
      const pathname = node.properties.find(p => p.name?.text === "pathname");
      if (pathname?.initializer) target(pathname.initializer, method, true);
      return;
    }
    const raw = resolve(node);
    if (navigation && raw.startsWith("{}") && navigationValues[file.slice("apps/web/src/".length)]?.includes(text(node))) return;
    if (navigation && raw.startsWith("{}") && !raw.startsWith("{}/")) return fail(node, "Dynamic navigation " + text(node));
    check(node, method, raw, navigation);
  }
  function call(node) {
    const name = text(node.expression), args = node.arguments, first = args[0];
    if (!first) return;
    if (/^(?:(?:window|document)\.)?location\.(assign|replace)$|^(navigate|redirect|window.open)$/.test(name)) return target(first, "GET", true);
    if (templates && name === "send") return check(first, args[2] ? resolve(args[2]) : "GET", "/api/v1/templates" + resolve(first));
    if (wearable && name === "post") return check(first, "POST", artifact + "/data/" + resolve(first));
    if (copy && name === "get") return check(first, args[1] ? "POST" : "GET", resolve(first));
    if (name === "checkIdentity" && args[1]) return target(args[1], "GET");
    if (name === "submitCode") return target(first, "POST");
    // Only the original transport expression inside its wrapper can defer to
    // the caller checks above (or the shared client read() check below).
    const wrapper = ts.findAncestor(node, ts.isFunctionDeclaration)?.name?.text;
    // The router reloads its current screen. The viewer wrapper forwards the
    // caller's arguments unchanged and tracks 401s. Check its bound names below.
    if (file === "apps/web/src/entry.client.tsx" && name === "fetch" && text(first) === "request.url" &&
        ts.findAncestor(node, parent => ts.isCallExpression(parent) && text(parent.expression) === "keepLibrary")) return;
    if (file === "apps/web/src/use-same-viewer.ts" && wrapper === "useSameViewer" && text(node) === "request(...args)") return;
    if (file === "packages/client/src/index.ts" && wrapper === "read" && name === "fetcher" &&
        text(first) === "url" && text(values.get("url")) === "new URL(path, base)") return;
    if (templates && wrapper === "send" && name === "read" && text(first) === "root + path" &&
        resolve(values.get("root")) === "api/v1/templates") return;
    if (copy && wrapper === "get" && name === "fetch" && text(first) === "url") return;
    if (wearable && wrapper === "post" && name === "request" && text(first) === "url" &&
        resolve(first).split("?")[0] === artifact + "/data/{}") return;
    if (file === "apps/web/src/account-watch.ts" && wrapper === "checkIdentity" && name === "request" && text(first) === "path") return;
    if (!viewerRequests.has(name) && !/^(?:(?:window|globalThis)\.)?fetch$|^(request|json)$/.test(name) && !(client && ["read", "fetcher"].includes(name))) return;
    const delegated = delegates.get(file + ":" + name + ":" + text(first));
    if (delegated) {
      for (const route of delegated) check(first, ...route.split(" "));
      return;
    }
    const init = args[name === "read" ? 2 : 1];
    const options = init && ts.isIdentifier(init) ? values.get(init.text) : init;
    const method = options && ts.isObjectLiteralExpression(options) && options.properties.find(p => p.name?.text === "method");
    const verb = method?.initializer;
    if (file === "apps/web/src/use-connectors.ts" && method && !verb) {
      for (const action of ["secret", "approve", "run", "google", "linear"]) {
        for (const m of action === "secret" ? ["PUT", "DELETE"] : ["POST"]) check(first, m, resolve(first).replace(/\{\}$/, action));
      }
      return;
    }
    if (verb && ts.isConditionalExpression(verb)) {
      for (const part of [verb.whenTrue, verb.whenFalse]) target(first, resolve(part).toUpperCase());
    } else target(first, method ? resolve(verb).toUpperCase() : "GET");
  }
  function visit(node) {
    if (file === "apps/web/src/mobile-handoff.ts" && ts.isReturnStatement(node) &&
        ts.findAncestor(node, ts.isFunctionDeclaration)?.name?.text === "mobileHandoff" &&
        node.expression?.kind !== ts.SyntaxKind.NullKeyword && !resolve(node.expression).startsWith("dev.reslope.app:/open?")) {
      fail(node, "Mobile handoff must return the app scheme or null");
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      values.set(node.name.text, node.initializer);
      if (node.initializer && ts.isCallExpression(node.initializer) && text(node.initializer.expression) === "useSameViewer") {
        viewerRequests.add(node.name.text);
      }
    }
    if (ts.isStringLiteralLike(node) && /^\/?api\//.test(node.text) && !ts.isCallExpression(node.parent)) {
      // Endpoint constants passed to UI helpers may never reach a local fetch call.
      const path = "/" + node.text.replace(/^\//, "").split(/[?#]/)[0];
      if (!path.endsWith("/") && !contracts.some(op => matches(op.path, path)) &&
          !(validExemption(webExemption, today) && webExemption.routes.some(route => matches(route.split(" ")[1], path)))) {
        fail(node, "Undeclared API path " + path);
      }
    }
    if (ts.isExpressionStatement(node) && node.expression.text === "use server") fail(node, "Server actions are forbidden");
    if (ts.isNewExpression(node) && /\bXMLHttpRequest$/.test(text(node.expression))) fail(node, "Use the contract client instead of XMLHttpRequest");
    if (ts.isCallExpression(node)) call(node);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && /\.(formAction|action)$/.test(text(node.left))) target(node.right, "GET");
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && /\blocation(?:\.href|\.pathname)?$/.test(text(node.left))) target(node.right, "GET", true);
    if (ts.isJsxAttribute(node) && node.initializer) {
      const tag = node.parent.parent, key = text(node.name);
      const value = attr => ts.isJsxExpression(attr) ? attr.expression : attr;
      const input = value(node.initializer);
      if (input && ["action", "formAction"].includes(key)) {
        const method = node.parent.properties.find(p => p.name?.text === "method")?.initializer;
        target(input, method ? resolve(value(method)).toUpperCase() : text(tag.tagName) === "MainPasscodeForm" ? "POST" : "GET");
      }
      if (input && ["href", "to"].includes(key) && text(tag.tagName) !== "link") target(input, "GET", true);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return problems;
}
